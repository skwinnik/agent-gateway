import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { Store } from "./store";

let dir: string;
let path: string;
let now: number;
let store: Store;
let db: DatabaseSync;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gateway-"));
  path = join(dir, "test.db");
  now = 1234;
  store = new Store(path, () => now);
  db = new DatabaseSync(path);
});

afterEach(() => {
  store.close();
  db.close();
  rmSync(dir, { recursive: true });
});

test("upgrading a daemon-only database is repeatable and retains identity and history", () => {
  const { daemonId, token } = store.create("Build");
  const credentials = store.redeem(token);
  store.register(store.authenticate(credentials));
  const replacement = store.issue(daemonId);
  store.close();
  db.exec("DROP TABLE messages; DROP TABLE conversations; DROP TABLE agents;");
  for (let i = 0; i < 2; i++) {
    store = new Store(path, () => now);
    expect(store.authenticate(credentials)).toEqual({ daemonId, generation: 1 });
    expect(store.records()).toEqual([{ daemonId, name: "Build", firstRegistration: now }]);
    expect(db.prepare("SELECT * FROM agents").all()).toEqual([]);
    expect(db.prepare("SELECT * FROM conversations").all()).toEqual([]);
    expect(db.prepare("SELECT * FROM messages").all()).toEqual([]);
    store.close();
  }
  store = new Store(path, () => now);
  expect(store.redeem(replacement).daemonId).toBe(daemonId);
});

test("a failed initial token write rolls back the entire insert", () => {
  db.exec(`CREATE TRIGGER reject_token AFTER INSERT ON daemons WHEN NEW.tokenDigest IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'rejected'); END`);
  expect(() => store.create("Build")).toThrow("rejected");
  expect(db.prepare("SELECT * FROM daemons").all()).toEqual([]);
});

test("only digests persist, and redemption is single-use even after reopening", () => {
  const { daemonId, token, expires } = store.create("Build");
  expect(expires).toBe(now + 900_000);
  expect(token).toMatch(/^st_[A-Za-z0-9_-]{43}$/);
  expect(db.prepare("SELECT tokenDigest, expires FROM daemons").get()).toEqual({
    tokenDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    expires,
  });
  expect(readFileSync(path).includes(token)).toBe(false);
  now = expires - 1;
  expect(() => store.redeem(token, crypto.randomUUID())).toThrow("identityMismatch");
  const credentials = store.redeem(token, daemonId);
  expect(credentials.key).toMatch(/^dk_[A-Za-z0-9_-]{43}$/);
  store.close();
  store = new Store(path, () => now);
  expect(store.authenticate(credentials)).toEqual({ daemonId, generation: 1 });
  expect(() => store.redeem(token)).toThrow("invalidToken");
  expect(readFileSync(path).includes(credentials.key)).toBe(false);
});

test("a token is invalid at exactly fifteen minutes", () => {
  const { token } = store.create("Build");
  now += 900_000;
  expect(() => store.redeem(token)).toThrow("invalidToken");
});

test("replacement invalidates stale generations after commit and revoke rejects the new key", () => {
  const { token, daemonId } = store.create("Build");
  const identity = store.authenticate(store.redeem(token));
  const invalidate = vi.fn();
  store.onInvalidate = invalidate;
  const replacement = store.issue(daemonId);
  expect(invalidate).not.toHaveBeenCalled();
  invalidate.mockImplementationOnce(() => {
    expect(db.prepare("SELECT generation FROM daemons").get()).toEqual({ generation: 2 });
  });
  const credentials = store.redeem(replacement);
  expect(() => store.register(identity)).toThrow("rejectedKey");
  expect(() => store.revoke(crypto.randomUUID())).toThrow("identityMismatch");
  expect(invalidate).toHaveBeenCalledExactlyOnceWith(daemonId, "credentials");
  store.revoke(daemonId);
  expect(invalidate).toHaveBeenCalledTimes(2);
  expect(() => store.authenticate(credentials)).toThrow("rejectedKey");
});

test("deletion permanently removes the identity, key and outstanding token", () => {
  const { daemonId, token } = store.create("Build");
  const credentials = store.redeem(token);
  const identity = store.authenticate(credentials);
  store.register(identity);
  const replacement = store.issue(daemonId);
  const retained = store.create("Build");
  store.revoke(retained.daemonId);
  store.delete(daemonId);
  expect(() => store.register(identity)).toThrow("rejectedKey");
  store.close();
  store = new Store(path, () => now);
  expect(() => store.record(daemonId)).toThrow("identityMismatch");
  expect(() => store.issue(daemonId)).toThrow("identityMismatch");
  expect(() => store.authenticate(credentials)).toThrow("rejectedKey");
  expect(() => store.redeem(replacement)).toThrow("invalidToken");
  expect(store.redeem(store.issue(retained.daemonId)).daemonId).toBe(retained.daemonId);
  expect(store.create("Build").daemonId).not.toBe(daemonId);
});

test("a failed delete preserves the record, key and replacement token", () => {
  const { daemonId, token } = store.create("Build");
  const credentials = store.redeem(token);
  const replacement = store.issue(daemonId);
  const invalidate = vi.fn();
  store.onInvalidate = invalidate;
  db.exec(`CREATE TRIGGER reject_delete AFTER DELETE ON daemons
    BEGIN SELECT RAISE(ABORT, 'delete failed'); END`);
  expect(() => store.delete(daemonId)).toThrow("delete failed");
  expect(invalidate).not.toHaveBeenCalled();
  expect(store.record(daemonId).name).toBe("Build");
  expect(store.authenticate(credentials).daemonId).toBe(daemonId);
  expect(store.redeem(replacement).daemonId).toBe(daemonId);
});

test("shared bindings, moves, repair and deletion preserve the first lock", () => {
  const h = store.history;
  const input = {
    name: "One",
    daemonId: store.create("Host").daemonId,
    runtimeId: "work",
    workspace: "/app",
  };
  const a = h.createAgent(input);
  const b = h.createAgent(input);
  expect(a.agentId).not.toBe(b.agentId);
  const chat = h.createConversation(a.agentId);
  h.updateConversation(chat.conversationId, { archived: true });
  const renamed = h.editAgent(a, { name: "New" });
  expect(renamed).toMatchObject({
    name: "New",
    environmentRevision: 1,
    chatCount: 1,
    writableChatCount: 1,
  });
  const moved = h.editAgent(renamed, {
    daemonId: store.create("Host").daemonId,
    runtimeId: "other",
    workspace: "/new",
  });
  expect(moved).toMatchObject({ environmentRevision: 2, chatCount: 1, writableChatCount: 0 });
  const back = h.editAgent(moved, input);
  expect(h.editAgent(back, input).environmentRevision).toBe(3);
  h.transaction(() => h.invalidate(a.agentId, "runtime_deleted"));
  const lost = h.editAgent(h.agent(a.agentId), { name: "Offline" });
  expect(lost).toMatchObject({ available: false, environmentRevision: 3 });
  expect(h.editAgent(lost, input)).toMatchObject({
    available: true,
    environmentRevision: 4,
    writableChatCount: 0,
  });
  h.deleteAgent(a.agentId);
  expect(h.agents()).toEqual([b]);
  expect(() => h.agent(a.agentId)).toThrow("No agent");
  expect(h.conversation(chat.conversationId).readOnlyReason).toBe("environment_changed");
});

test("independent threads, archives and ordered exchanges survive moves and restarts", () => {
  const h = store.history;
  const agent = h.createAgent({
    daemonId: store.create("Host").daemonId,
    name: "A",
    runtimeId: "work",
    workspace: "/app",
  });
  const one = h.createConversation(agent.agentId);
  const two = h.createConversation(agent.agentId);
  const id = one.conversationId;
  expect(h.conversations().map((c) => c.conversationId)).toEqual([id, two.conversationId].sort());
  h.updateConversation(id, { title: "Manual", archived: true });
  now++;
  const first = h.send(id, "first", () => "demo");
  const second = h.send(id, "second", () => "reply");
  expect(h.conversation(two.conversationId)).toEqual(two);
  h.send(two.conversationId, "  test\n  title ", () => "demo");
  expect(h.conversations()[0].title).toBe("test title");
  h.editAgent(agent, { ...agent, name: "Last", workspace: "/elsewhere" });
  h.deleteAgent(agent.agentId);
  store.close();
  store = new Store(path, () => now);
  expect(store.history.conversations({ archived: true })).toMatchObject([
    { title: "Manual", preview: "reply", canSend: false },
  ]);
  expect(store.history.conversation(id)).toMatchObject({
    agentName: "Last",
    agentDeleted: true,
    snapshot: one.snapshot,
    readOnlyReason: "environment_changed",
    messages: [...first.messages, ...second.messages],
    messageCount: 4,
    lastActivityAt: new Date(now).toISOString(),
  });
});

test("a failed second insert rolls back both messages and metadata", () => {
  const h = store.history;
  const agent = h.createAgent({
    daemonId: store.create("Host").daemonId,
    name: "A",
    runtimeId: "work",
    workspace: "/app",
  });
  const chat = h.createConversation(agent.agentId);
  db.exec(`CREATE TRIGGER reject_reply AFTER INSERT ON messages WHEN NEW.role='assistant'
    BEGIN SELECT RAISE(ABORT,'failed'); END`);
  now++;
  expect(() => h.send(chat.conversationId, "first", () => "demo")).toThrow("failed");
  expect(h.conversation(chat.conversationId)).toEqual(chat);
});

test("rotation and failed chat invalidation preserve the host binding and credentials", () => {
  const { daemonId, token } = store.create("Host");
  store.redeem(token);
  const a = store.history.createAgent({
    daemonId,
    name: "A",
    runtimeId: "work",
    workspace: "/work",
  });
  const chat = store.history.createConversation(a.agentId);
  store.revoke(daemonId);
  const credentials = store.redeem(store.issue(daemonId));
  const pending = store.issue(daemonId);
  const invalidate = vi.fn();
  store.onInvalidate = invalidate;
  db.exec(
    `CREATE TRIGGER reject_lock AFTER UPDATE ON conversations BEGIN SELECT RAISE(ABORT,'failed'); END`,
  );
  expect(() => store.delete(daemonId)).toThrow("failed");
  expect(invalidate).not.toHaveBeenCalled();
  expect(store.history.conversation(chat.conversationId)).toEqual(chat);
  expect(store.authenticate(credentials).daemonId).toBe(daemonId);
  expect(store.redeem(pending).daemonId).toBe(daemonId);
});
test("execution migration preserves locked archived Demo history and never invents sessions", () => {
  const { token, daemonId } = store.create("Host");
  const credentials = store.redeem(token);
  const agent = store.history.createAgent({
    daemonId,
    name: "A",
    runtimeId: "work",
    workspace: "/app",
  });
  const { conversationId } = store.history.createConversation(agent.agentId);
  store.history.send(conversationId, "first", () => "demo");
  store.history.updateConversation(conversationId, { archived: true });
  store.history.deleteAgent(agent.agentId);
  const original = store.history.conversation(conversationId);
  store.close();
  db.exec(
    "DROP TABLE turnPermissions; DROP TABLE turnTools; DROP TABLE turnMessages; DROP TABLE turns; DROP TABLE agentSessions; DROP TABLE conversationCursors;",
  );
  for (let i = 0; i < 3; i++) {
    store = new Store(path, () => now);
    expect(store.authenticate(credentials)).toMatchObject({ daemonId });
    expect(store.history.conversation(conversationId)).toEqual(original);
    expect(db.prepare("SELECT * FROM agentSessions").all()).toEqual([]);
    expect(db.prepare("SELECT * FROM turns").all()).toEqual([]);
    if (i < 2) store.close();
  }
});
test("repeatable Telegram migration keeps live Web bindings, locks and queue order", () => {
  const daemonId = store.create("Host").daemonId;
  const h = store.history;
  const make = () => h.createAgent({ daemonId, name: "A", runtimeId: "work", workspace: "/app" });
  const a = make(),
    locked = h.createConversation(a.agentId);
  h.deleteAgent(a.agentId);
  const chat = h.createConversation(make().agentId),
    id = chat.conversationId;
  db.prepare("INSERT INTO agentSessions VALUES(?,?,?,?,?,?,?,NULL)").run(
    "ref",
    id,
    daemonId,
    1,
    "binding",
    "session",
    chat.createdAt,
  );
  const queue = ["second", "third"].map((text) => ({ text, requestId: crypto.randomUUID() }));
  for (const item of queue) store.turns.enqueue(id, item);
  store.close();
  for (const table of [
    "Handles",
    "Decisions",
    "Delivery",
    "Steering",
    "Receipts",
    "Inputs",
    "Routes",
    "Bots",
    "Discoveries",
  ])
    db.exec("DROP TABLE telegram" + table);
  for (let i = 0; i < 3; i++) {
    store = new Store(path, () => now);
    expect(store.history.conversation(id)).toEqual(chat);
    expect(store.history.conversation(locked.conversationId).readOnlyReason).toBe("agent_deleted");
    expect(store.turns.queue(id)).toEqual(queue);
    expect(db.prepare("SELECT sessionId FROM agentSessions WHERE retiredAt IS NULL").all()).toEqual(
      [{ sessionId: "session" }],
    );
    expect(db.prepare("SELECT * FROM telegramBots").all()).toEqual([]);
    expect(db.prepare("SELECT * FROM telegramRoutes").all()).toEqual([]);
    if (i < 2) store.close();
  }
});
test("default enrollment reserves one ID atomically and never reissues a lost token", () => {
  const manual = store.create("Local");
  expect(store.defaultDaemon()).toBeNull();
  db.exec(
    `CREATE TRIGGER reject_default AFTER INSERT ON developmentDaemon BEGIN SELECT RAISE(ABORT,'failed'); END`,
  );
  expect(() => store.provisionDefault()).toThrow("failed");
  expect(store.records()).toHaveLength(1);
  db.exec("DROP TRIGGER reject_default");
  const { daemonId, token } = store.provisionDefault();
  expect(daemonId).not.toBe(manual.daemonId);
  expect(store.provisionDefault()).toEqual({ daemonId });
  expect(store.redeem(token!, daemonId)).toMatchObject({ daemonId });
  store.revoke(daemonId);
  expect(store.provisionDefault()).toEqual({ daemonId });
  store.delete(daemonId);
  expect(store.defaultDaemon()).toBeNull();
});

test.each(["work", "builtin:pi"])("upgrades keep %s host paths and live sessions", (runtimeId) => {
  const { daemonId } = store.create("Work");
  const { providerId } = store.providers.create({
    name: "Local",
    baseUrl: "http://localhost/v1",
    auth: { mode: "none" },
  });
  const workspace =
    runtimeId === "work" ? "/srv/work" : "/old/pi-workspaces/" + crypto.randomUUID();
  const a = store.history.createAgent({
    daemonId,
    runtimeId,
    name: "A",
    workspace,
    ...(runtimeId === "builtin:pi" && {
      modelSelection: { providerId, keyId: null, model: "test" },
    }),
  });
  const chat = store.history.createConversation(a.agentId);
  db.prepare("INSERT INTO agentSessions VALUES(?,?,?,?,?,?,?,NULL)").run(
    "ref",
    chat.conversationId,
    daemonId,
    1,
    "binding",
    "session",
    chat.createdAt,
  );
  store.close();
  store = new Store(path, () => now);
  expect(store.history.agent(a.agentId)).toMatchObject({
    workspace,
    environmentRevision: 1,
    writableChatCount: 1,
  });
  expect(store.history.conversation(chat.conversationId)).toEqual(chat);
  expect(db.prepare("SELECT sessionId FROM agentSessions WHERE retiredAt IS NULL").all()).toEqual([
    { sessionId: "session" },
  ]);
});

test("older chats keep an absent snapshot across repeated upgrades and later edits", () => {
  const daemonId = store.create("Work").daemonId;
  const a = store.history.createAgent({
    daemonId,
    name: "A",
    runtimeId: "work",
    workspace: "/app",
  });
  const old = store.history.createConversation(a.agentId);
  store.close();
  db.exec(
    "ALTER TABLE agents DROP COLUMN instructions; ALTER TABLE agents DROP COLUMN modelSelection; ALTER TABLE conversations DROP COLUMN instructions;",
  );
  const original = { mode: "append" as const, text: "Original" };
  store = new Store(path, () => now);
  const updated = store.history.editAgent(store.history.agent(a.agentId), {
    instructions: original,
  });
  const next = store.history.createConversation(a.agentId);
  store.history.updateConversation(next.conversationId, { archived: true });
  store.history.editAgent(updated, { instructions: { mode: "replace", text: "Changed" } });
  store.close();
  store = new Store(path, () => now);
  expect(store.history.conversation(old.conversationId)).toEqual(old);
  expect(store.history.instructions(old.conversationId)).toBeUndefined();
  expect(store.history.instructions(next.conversationId)).toEqual(original);
  expect(JSON.stringify(store.history.conversation(next.conversationId))).not.toContain("Original");
  expect(store.history.agent(a.agentId).instructions?.text).toBe("Changed");
});
