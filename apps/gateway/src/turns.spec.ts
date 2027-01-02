import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, expect, onTestFinished, vi } from "vite-plus/test";
import { type Progress, sessionLimits } from "@agent-gateway/protocol";
import { Store } from "./store";
import { Coordinator } from "./coordinator";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "turns-")),
    path = join(dir, "gateway.db");
  let now = Date.now();
  let store = new Store(path, () => now);
  const db = new DatabaseSync(path);
  onTestFinished(() => {
    store.close();
    db.close();
    rmSync(dir, { recursive: true });
  });
  const { daemonId, token } = store.create("Work");
  const online = () => ({ ...store.authenticate(credentials), instanceId });
  const credentials = store.redeem(token),
    instanceId = crypto.randomUUID();
  const agent = store.history.createAgent({
    daemonId,
    name: "A",
    runtimeId: "local",
    workspace: "/app",
  });
  const { conversationId: id } = store.history.createConversation(agent.agentId);
  const submit = (text = "hello", request = crypto.randomUUID(), chat = id) =>
    store.turns.submit(chat, request, text, online);
  return {
    get store() {
      return store;
    },
    db,
    id,
    agent,
    submit,
    online,
    advance: (ms: number) => (now += ms),
    reopen() {
      store.close();
      store = new Store(path, () => now);
    },
  };
}
test("one durable admission, manual title, archive and concurrent legacy history", () => {
  const f = fixture(),
    request = crypto.randomUUID();
  f.store.history.updateConversation(f.id, { title: "Manual", archived: true });
  const { turn } = f.submit("text", request);
  expect(() => f.submit()).toThrow("current turn");
  const other = f.store.history.createConversation(f.agent.agentId);
  expect(f.submit("other", request, other.conversationId).created).toBe(true);
  f.store.history.send(f.id, "demo", () => "reply");
  f.reopen();
  expect(f.submit("text", request)).toEqual({ created: false, turn });
  expect(() => f.submit("different", request)).toThrow("different text");
  expect(f.store.history.conversation(f.id)).toMatchObject({
    title: "Manual",
    archivedAt: expect.any(String),
    messageCount: 3,
  });
  expect(turn.messageIds).toEqual([turn.userMessageId]);
});
test("queued messages survive a restart and failed admission, and disappear on permanent lock", () => {
  const f = fixture();
  const { turn } = f.submit();
  const next = { requestId: crypto.randomUUID(), text: "follow up" };
  f.store.turns.enqueue(f.id, next);
  f.store.turns.cancel(f.id, turn.turnId);
  f.reopen();
  expect(f.store.turns.queue(f.id)).toEqual([next]);
  expect(() => f.submit("skip")).toThrow("pending messages");
  expect(() =>
    f.store.turns.submit(f.id, next.requestId, next.text, () => {
      throw Error("offline");
    }),
  ).toThrow("offline");
  expect(f.store.turns.queue(f.id)).toEqual([next]);
  f.store.history.deleteAgent(f.agent.agentId);
  expect(f.store.turns.queue(f.id)).toEqual([]);
  expect(() => f.store.turns.enqueue(f.id, next)).toThrow("read-only");
});
test("failed admission rolls back the user message, cursor and title", () => {
  const f = fixture();
  f.db.exec(
    "CREATE TRIGGER reject_turn AFTER INSERT ON turns BEGIN SELECT RAISE(ABORT,'rollback'); END",
  );
  expect(() => f.submit()).toThrow("rollback");
  expect(f.store.history.conversation(f.id)).toMatchObject({ title: null, messages: [] });
  expect(f.store.history.cursor(f.id)).toBe(0);
});
function active() {
  const f = fixture(),
    { turn } = f.submit();
  const owner = f.store.turns.identity(f.store.turns.row(turn.turnId)!);
  const session = { bindingId: crypto.randomUUID(), sessionId: "one" };
  const apply = (sequence: number, event: Progress) =>
    f.store.turns.apply({ owner, sequence, event });
  const view = () => f.store.turns.list(f.id)[0];
  return { f, owner, session, apply, view };
}
test("checkpoint and partial progress persist together across gaps and rollback", () => {
  const { f, apply, session, view } = active();
  apply(1, { kind: "ready", session });
  const chunk = { kind: "text", text: "abc", messageId: "first" } as const;
  expect(apply(3, chunk)?.gap).toBe(true);
  apply(2, chunk);
  expect(apply(2, chunk)?.accepted).toBe(false);
  apply(3, { kind: "tool", tool: { toolCallId: "x", title: "Read" } });
  apply(4, { kind: "tool", tool: { toolCallId: "x", status: "completed" } });
  apply(5, { kind: "text", text: "def", messageId: "second" });
  f.db.exec(
    "CREATE TRIGGER reject_update AFTER UPDATE ON turns BEGIN SELECT RAISE(ABORT,'rollback'); END",
  );
  expect(() => apply(6, chunk)).toThrow("rollback");
  f.reopen();
  expect(f.store.turns.pending()[0].sequence).toBe(5);
  expect(f.store.history.conversation(f.id).messages.map((m) => m.text)).toEqual([
    "hello",
    "abc",
    "def",
  ]);
  f.db.exec("DROP TRIGGER reject_update");
  apply(6, chunk);
  apply(7, { kind: "stopped", reason: "max_tokens" });
  expect(apply(8, chunk)?.accepted).toBe(false);
  expect(view()).toMatchObject({
    state: "stopped",
    stopReason: "max_tokens",
    tools: [{ title: "Read", status: "completed", position: 2 }],
  });
  expect(f.db.prepare("SELECT * FROM telegramDelivery").all()).toEqual([]);
  expect(f.db.prepare("SELECT * FROM telegramLive").all()).toEqual([]);
  expect(f.store.history.conversation(f.id).messages.map((m) => m.text)).toEqual([
    "hello",
    "abcabc",
    "def",
  ]);
});
test("recovery keeps the original MCP rows and late Pi progress cannot change their outcomes", () => {
  const { f, apply, owner, session, view } = active();
  apply(1, { kind: "ready", session });
  f.db.prepare("UPDATE conversations SET runtimeId='builtin:pi' WHERE conversationId=?").run(f.id);
  const mcp = { server: "Original", remoteTool: "read" };
  const tools = ["sent", "pending"].map((state) => {
    const requestId = "m:" + crypto.randomUUID();
    const tool = { toolCallId: "gateway-mcp:" + requestId, title: "MCP", mcp };
    f.db.prepare("INSERT INTO mcpCalls VALUES(?,?,?)").run(owner.turnId, requestId, state);
    f.db
      .prepare("INSERT INTO turnTools VALUES(?,?,?,1)")
      .run(owner.turnId, tool.toolCallId, JSON.stringify(tool));
    return tool;
  });
  apply(2, { kind: "text", text: "After" });
  f.reopen();
  const sessions = new Coordinator(f.store, () => true);
  try {
    for (const [index, { toolCallId }] of tools.entries())
      apply(3 + index, { kind: "tool", tool: { toolCallId, title: "MCP", status: "completed" } });
    expect(f.store.turns.list(f.id, "mcp")[0].tools).toMatchObject([
      { ...tools[0], position: 1, title: "MCP outcome unknown", status: "failed" },
      { ...tools[1], position: 1, title: "MCP request declined or expired", status: "failed" },
    ]);
    expect(view().tools.every((tool) => !("mcp" in tool))).toBe(true);
  } finally {
    sessions.close();
  }
});

test("an empty turn has no synthetic message", () => {
  const { apply, view, session } = active();
  apply(1, { kind: "ready", session });
  apply(2, { kind: "stopped", reason: "end_turn" });
  expect(view().messageIds).toHaveLength(1);
});
function waiting() {
  const { f, apply, session } = active();
  apply(1, { kind: "ready", session });
  apply(2, { kind: "stopped", reason: "end_turn" });
  const { turn } = f.submit("pending"),
    bindingId = crypto.randomUUID();
  const owner = f.store.turns.identity(f.store.turns.row(turn.turnId)!);
  f.store.turns.apply({ owner, sequence: 1, event: { kind: "lost", bindingId } });
  const confirm = () => f.store.turns.confirm(f.id, turn.turnId, () => {});
  return { f, turn, owner, bindingId, confirm };
}
test("a single confirmation and durable boundary replace the old session atomically", () => {
  const { f, turn, owner, bindingId, confirm } = waiting();
  f.reopen();
  const row = confirm();
  expect(f.store.turns.start(row).text).toBe("pending");
  expect(confirm).toThrow();
  expect(() =>
    f.store.turns.apply({
      owner,
      sequence: 2,
      event: { kind: "ready", session: { sessionId: "x", bindingId: crypto.randomUUID() } },
    }),
  ).toThrow();
  f.store.turns.apply({
    owner,
    sequence: 2,
    event: { kind: "ready", session: { sessionId: "two", bindingId } },
  });
  f.reopen();
  expect(f.store.turns.list(f.id)[1]).toMatchObject({
    freshContext: true,
    userMessageId: turn.userMessageId,
  });
  expect(f.db.prepare("SELECT sessionId FROM agentSessions WHERE retiredAt IS NULL").all()).toEqual(
    [{ sessionId: "two" }],
  );
  expect(f.store.history.conversation(f.id).messages.map((m) => m.text)).toEqual([
    "hello",
    "pending",
  ]);
});
test.each(["cancel", "expire"])(
  "%s leaves the pending text unsent with the original session",
  (mode) => {
    const { f, turn, confirm } = waiting();
    if (mode === "cancel") f.store.turns.cancel(f.id, turn.turnId);
    else {
      f.advance(sessionLimits.choice);
      f.store.turns.expire();
    }
    expect(confirm).toThrow();
    expect(f.store.turns.list(f.id)[1]).toMatchObject({
      promptAuthorized: false,
      freshContext: false,
    });
    const next = f.submit("later");
    expect(f.store.turns.start(f.store.turns.row(next.turn.turnId)!).session?.sessionId).toBe(
      "one",
    );
  },
);
test.each(["move", "delete", "runtime", "daemon"])(
  "%s locks archived chats and cancels only after commit",
  (mode) => {
    const { f, apply, session } = active();
    const h = f.store.history;
    const other = h.createAgent({ ...f.agent, name: "Other" });
    const chat = h.createConversation(other.agentId);
    f.submit("other", crypto.randomUUID(), chat.conversationId);
    h.updateConversation(f.id, { archived: true });
    const agent = h.editAgent(f.agent, { name: "New" });
    const permissionId = crypto.randomUUID();
    apply(1, { kind: "ready", session });
    apply(2, {
      kind: "permission",
      permission: {
        permissionId,
        expiresAt: Date.now() + 10000,
        tool: { toolCallId: "tool", title: "Read" },
        options: [{ kind: "allow_once", optionId: "yes", name: "Yes" }],
      },
    });
    const cancel = vi.fn();
    h.onCancel = cancel;
    const lock = () => {
      if (mode === "move") h.editAgent(agent, { ...agent, workspace: "/new" });
      if (mode === "delete") h.deleteAgent(agent.agentId);
      if (mode === "runtime") h.reconcile(agent.daemonId, h.bindings(agent.daemonId));
      if (mode === "daemon") f.store.delete(agent.daemonId);
    };
    f.db.exec(
      "CREATE TRIGGER reject_lock AFTER UPDATE ON conversations BEGIN SELECT RAISE(ABORT,'rollback'); END",
    );
    expect(lock).toThrow("rollback");
    expect(cancel).not.toHaveBeenCalled();
    expect(f.store.turns.list(f.id)[0].permissions).toHaveLength(1);
    f.db.exec("DROP TRIGGER reject_lock");
    lock();
    expect(cancel).toHaveBeenCalledTimes(mode === "move" || mode === "delete" ? 1 : 2);
    expect(f.store.turns.list(f.id)[0]).toMatchObject({ state: "cancelling", permissions: [] });
    apply(3, { kind: "stopped", reason: "end_turn" });
    expect(f.store.turns.list(f.id)[0].stopReason).toBe("end_turn");
  },
);
test("a permanent lock before readiness prevents the prompt and pending confirmation", () => {
  const { f, apply, session, view } = active();
  f.store.history.deleteAgent(f.agent.agentId);
  expect(apply(1, { kind: "ready", session })?.accepted).toBe(false);
  expect(view().state).toBe("cancelled_before_send");
  const wait = waiting();
  wait.f.store.history.deleteAgent(wait.f.agent.agentId);
  expect(wait.confirm).toThrow();
});
import { setup as telegram } from "./telegram/fixture";
test("separates assistant chunks at a confirmed injection without moving the owner", async () => {
  const f = await telegram(),
    id = f.start();
  f.ready(id, true);
  const owner = f.store.routes.active(id)!;
  f.progress(id, { kind: "text", text: "first", messageId: "same" });
  f.start({ senderId: "20", text: "earlier" });
  const inputId = f.receive({ mention: true, text: "adjust" })!.requestId!;
  f.progress(id, { kind: "steered", inputId, outcome: "injected" });
  f.progress(id, { kind: "text", text: "after", messageId: "same" });
  expect(f.store.history.conversation(id).messages.map((m) => m.text)).toEqual([
    "hello",
    "first",
    "adjust",
    "after",
  ]);
  expect(f.store.routes.active(id)?.userMessageId).toBe(owner.userMessageId);
  expect(f.store.turns.queue(id).map((q) => q.text)).toEqual(["earlier"]);
});
test("preserves an admitted original reply on fallback and ignores later unaddressed replies", async () => {
  const f = await telegram();
  f.update({ ...f.settings, groups: [{ ...f.settings.groups[0], response: "addressed" }] });
  const id = f.start({ mention: true, messageId: "8" });
  f.ready(id, true);
  f.start({ senderId: "20", mention: true, text: "before" });
  const inputId = f.receive({ replyId: "8", text: "adjust" })!.requestId!;
  f.start({ senderId: "20", mention: true, text: "after" });
  f.progress(id, { kind: "steered", inputId, outcome: "promptRequired" });
  expect(f.store.turns.queue(id).map((m) => m.text)).toEqual(["before", "adjust", "after"]);
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  expect(f.receive({ replyId: "8" })).toBeUndefined();
  f.ready(id, true);
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  expect(f.store.routes.active(id)?.requestId).toBe(inputId);
});

test("never restores a revoked correction on a late fallback or management resume", async () => {
  const f = await telegram();
  const group = f.settings.groups[0];
  const open = { ...f.settings, steering: { who: "everyone" as const, triggers: "any" as const } };
  f.update(open);
  const id = f.start();
  f.ready(id, true);
  const inputId = f.receive({ senderId: "20", text: "revoked" })!.requestId!;
  expect(f.send.mock.calls.at(-1)?.[0].method).toBe("sessions.steer");
  f.update({ ...open, groups: [{ ...group, audience: { kind: "selected", users: ["10"] } }] });
  f.update(open);
  f.progress(id, { kind: "steered", inputId, outcome: "promptRequired" });
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  expect(f.store.turns.head(id)).toBeUndefined();
  expect(() => f.sessions.resumeQueue(id, inputId)).toThrow();
  expect(f.store.routes.audit(id).inputs.at(-1)?.disposition).toBe("uncertain");
});

test("an edit before first send and a clear during queued work never change chat instructions", () => {
  const f = fixture(),
    h = f.store.history;
  const original = { mode: "append" as const, text: "Once" };
  const a = h.editAgent(f.agent, { instructions: original });
  const id = h.createConversation(a.agentId).conversationId;
  const b = h.editAgent(a, { instructions: { mode: "replace", text: "Other" } });
  f.submit("first", crypto.randomUUID(), id);
  f.store.turns.enqueue(id, { text: "second", requestId: crypto.randomUUID() });
  h.editAgent(b, { instructions: null });
  expect(h.instructions(h.createConversation(a.agentId).conversationId)).toBeUndefined();
  f.reopen();
  expect(f.store.history.instructions(id)).toEqual(original);
  expect(f.store.turns.queue(id)).toHaveLength(1);
});
