import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { onTestFinished } from "vite-plus/test";
import { Store } from "../store";
import { expect, it } from "vite-plus/test";
import { access, assignments, defaults, effective } from "./policy";
import { setup } from "./fixture";
import { convert } from "./migration";

const primary = crypto.randomUUID(),
  devops = crypto.randomUUID(),
  missing = crypto.randomUUID();
function legacy(agentId: string = primary) {
  const group = {
    agentId: devops,
    chatId: "-5",
    topicScope: "all",
    response: "addressed",
    audience: { kind: "selected", users: ["10"] },
    busy: "queue",
    steering: { who: "everyone", triggers: ["bot"] },
    whoCanApprove: { kind: "author" },
    topics: [
      { topicId: "general", agentId: missing, whoCanApprove: { kind: "nobody" } },
      { topicId: "12", agentId: missing, busy: "steer", audience: { kind: "selected", users: [] } },
      { topicId: "15", agentId, response: "all" },
    ],
  };
  return {
    botId: crypto.randomUUID(),
    identity: { id: "9", usernames: ["bot"], privacy: null, privateTopics: false, canJoin: true },
    enabled: true,
    status: "polling",
    revision: 8,
    diagnostic: null,
    settings: {
      ...defaults(),
      agentId,
      private: { enabled: true, users: ["10"], busy: "queue" },
      groups: [
        group,
        { ...group, chatId: "-6", topicScope: "selected" },
        { ...group, chatId: "-7", topicScope: "selected", topics: [] },
      ],
    },
  };
}

it("preserves the former field-by-field resolver across destinations and scopes", () => {
  const old = legacy(),
    b = convert(old);
  expect(b.connections.map((c) => c.agentId)).toEqual([primary, devops, missing]);
  expect(b.connections.every((c) => c.enabled)).toBe(true);
  for (const g of old.settings.groups)
    for (const topicId of ["general", "root", "77", "12", "15"]) {
      const t = g.topics.find((t) => t.topicId === topicId);
      const where = { chatId: g.chatId, topicId, private: false };
      const expected =
        !t && g.topicScope === "selected"
          ? undefined
          : {
              agentId: t?.agentId ?? g.agentId,
              response: t?.response ?? g.response,
              audience: t?.audience ?? g.audience,
              busy: t?.busy ?? g.busy,
              steering: g.steering,
              whoCanApprove: t?.whoCanApprove ?? g.whoCanApprove,
            };
      expect(effective(b, where)).toEqual(expected);
      for (const user of ["10", "20"])
        expect(access(b, where, user)).toEqual(
          expected?.audience.users.includes(user) ? expected : undefined,
        );
    }
  const dm = { chatId: "10", topicId: "12", private: true };
  expect(access(b, dm, "10")).toMatchObject({
    agentId: primary,
    busy: "queue",
    response: "all",
    whoCanApprove: { kind: "everyone" },
    steering: { who: "everyone", triggers: "any" },
  });
  old.settings.private.enabled = false;
  const disabled = convert({ ...old, enabled: false, status: "disabled" });
  expect(assignments(disabled.connections).owner(dm)?.agentId).toBe(primary);
  expect(disabled.status).toBe("idle");
  expect(disabled.connections.every((c) => !c.enabled)).toBe(true);
  expect(access(disabled, dm, "10")).toBeUndefined();
  expect(
    access(disabled, { chatId: "-5", topicId: "general", private: false }, "10"),
  ).toBeUndefined();
  b.connections[1].settings.groups[0].audience = { kind: "everyone" };
  expect(access(b, { chatId: "-5", topicId: "general", private: false }, "20")).toBeUndefined();
});

function beforeManagement(db: DatabaseSync) {
  db.exec(`DROP TABLE telegramManagers; DROP TABLE telegramManagedBots;
    DROP TABLE telegramManagedRequests; DROP TABLE telegramRotations;`);
}

it("keeps older turns on final delivery and enables live progress on promotion", async () => {
  const f = await setup();
  const completed = f.start({ topicId: "55" });
  f.ready(completed);
  f.progress(completed, { kind: "stopped", reason: "end_turn" });
  const id = f.start();
  f.ready(id);
  const permissionId = crypto.randomUUID();
  f.progress(id, {
    kind: "permission",
    permission: {
      permissionId,
      expiresAt: Date.now() + 60000,
      tool: { toolCallId: "a", title: "Read" },
      options: [{ optionId: "no", kind: "reject_once", name: "No" }],
    },
  });
  f.receive({ senderId: "20" });
  f.store.bots.db.exec(`DROP TABLE telegramParts; DROP TABLE telegramToolLines;
    DROP TABLE telegramBlocks; DROP TABLE telegramLive;`);
  const prior = f.store.routes.audit(completed).deliveries;
  for (let i = 0; i < 2; i++) {
    f.reopen();
    expect(f.store.routes.audit(completed).deliveries).toEqual(prior);
    expect(f.store.reviews.get(permissionId)?.state).toBe("pending");
    expect(f.store.bots.db.prepare("SELECT * FROM telegramLive").all()).toEqual([]);
  }
  f.progress(id, { kind: "resolved", permissionId });
  f.progress(id, { kind: "text", text: "old" });
  const answers = () => f.store.routes.audit(id).deliveries.filter((d) => d.kind === "answer");
  expect(answers()).toEqual([]);
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  expect(answers()).toHaveLength(1);
  expect(f.store.bots.db.prepare("SELECT turnId FROM telegramLive").all()).toEqual([
    { turnId: f.store.routes.active(id)!.turnId },
  ]);
  f.reopen();
  expect(answers()).toHaveLength(1);
});

it("adds empty management storage without rewriting current accounts or their traffic", async () => {
  const f = await setup();
  const id = f.start();
  const { db } = f.store.bots;
  beforeManagement(db);
  db.exec("UPDATE telegramBots SET offset=4,lastUpdate=123");
  db.prepare("INSERT INTO telegramReceipts VALUES(?,3,NULL)").run(f.b.botId);
  const snapshot = () => ({
    account: f.store.bots.row(f.b.botId),
    messages: f.store.history.conversation(id).messages,
    receipts: f.store.bots.db.prepare("SELECT * FROM telegramReceipts").all(),
  });
  const before = snapshot();
  for (let i = 0; i < 2; i++) {
    f.reopen();
    expect(snapshot()).toEqual(before);
    expect(f.store.bots.token(f.b.botId)).toBe("1:token");
    expect(f.pair().settings).toEqual(f.settings);
    expect(f.store.bots.db.prepare("SELECT * FROM telegramManagers").all()).toEqual([]);
  }
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "telegram-upgrade-")),
    file = join(dir, "test.db");
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const store = new Store(file),
    db = store.bots.db;
  const daemonId = store.create("Work").daemonId;
  const { agentId } = store.history.createAgent({
    daemonId,
    name: "Developer",
    runtimeId: "work",
    workspace: "/app",
  });
  const old = legacy(agentId),
    { botId } = old;
  const { conversationId: id } = store.history.createConversation(agentId, "telegram");
  store.history.append(id, "user", "Retained");
  beforeManagement(db);
  db.exec(`ALTER TABLE telegramBots DROP COLUMN policyVersion;
    ALTER TABLE telegramBots DROP COLUMN activations;
    ALTER TABLE telegramBots ADD COLUMN activated INTEGER;
    ALTER TABLE telegramDiscoveries DROP COLUMN agentId;
    ALTER TABLE telegramDelivery DROP COLUMN agentId;`);
  const secret = store.bots.vault.seal("9:private", [botId, 9, 3].join("/"));
  db.prepare(
    "INSERT INTO telegramBots(botId,account,data,secret,generation,offset,activated,lastUpdate) VALUES(?, '9', ?, ?,3,123,1000,1234)",
  ).run(botId, JSON.stringify(old), secret);
  db.prepare(
    "INSERT INTO telegramDiscoveries VALUES('obsolete',?,8,'user','old',9999999999999,NULL,'waiting')",
  ).run(botId);
  db.prepare("INSERT INTO telegramRoutes VALUES(?,?,'bot','10','root',?,8,NULL,0)").run(
    id,
    botId,
    agentId,
  );
  db.prepare("INSERT INTO telegramReceipts VALUES(?,122,'input')").run(botId);
  db.prepare(
    "INSERT INTO telegramInputs(requestId,conversationId,incoming,disposition) VALUES('input',?,?,'queued')",
  ).run(
    id,
    JSON.stringify({
      chatId: "10",
      topicId: "root",
      private: true,
      senderId: "10",
      text: "Waiting",
    }),
  );
  db.prepare(
    "INSERT INTO queuedMessages(conversationId,requestId,text) VALUES(?,'input','Waiting')",
  ).run(id);
  db.prepare(
    "INSERT INTO telegramDecisions(id,conversationId,turnId,expires,state,revision) VALUES('vote',?,'turn',9999999999999,'pending',8)",
  ).run(id);
  for (const conversationId of [id, null])
    db.prepare(
      "INSERT INTO telegramDelivery(id,botId,conversationId,chatId,topicId,senderId,kind,body,state) VALUES(?,?,?,'10','root','10','command','{}','pending')",
    ).run(crypto.randomUUID(), botId, conversationId);
  store.close();
  return { file, old, botId, id, agentId, secret };
}

it("retains credentials, work and conversation identity on two opens and invalidates unscoped codes", () => {
  const { file, old, botId, id, agentId, secret } = fixture();
  for (let i = 0; i < 2; i++) {
    const store = new Store(file);
    try {
      expect(store.bots.list()).toEqual([convert(old)]);
      expect(store.bots.row(botId)).toMatchObject({
        secret,
        offset: 123,
        lastUpdate: 1234,
        generation: 3,
        policyVersion: 3,
      });
      expect(store.bots.activated(store.bots.row(botId), agentId)).toBe(1000);
      expect(store.bots.token(botId)).toBe("9:private");
      expect(store.bots.discovery.waiting(botId)).toBe(false);
      expect(() => store.bots.discovery.get(agentId, botId, "obsolete")).toThrow();
      expect(store.bots.db.prepare("SELECT * FROM telegramReceipts").all()).toEqual([
        { botId, updateId: 122, requestId: "input" },
      ]);
      expect(store.routes.allowed(id, "input")).toBe(true);
      expect(store.turns.queue(id)).toHaveLength(1);
      expect(store.history.conversation(id).messages[0].text).toBe("Retained");
      expect(store.reviews.get("vote")?.state).toBe("pending");
      expect(
        store.bots.db.prepare("SELECT agentId,state FROM telegramDelivery ORDER BY position").all(),
      ).toEqual([
        { agentId, state: "pending" },
        { agentId: null, state: "suppressed" },
      ]);
    } finally {
      store.close();
    }
  }
});
it.each([true, false])(
  "preserves effective access across two upgrades with a version 2 bot enabled=%s",
  async (enabled) => {
    const f = await setup(),
      { botId } = f.b,
      { agentId } = f.agent;
    const other = f.another(),
      paused = f.another();
    f.connectAgent(other);
    f.exception(other, "8");
    f.connectAgent(paused);
    const old = f.exception(paused, "general", false);
    const { db } = f.store.bots;
    db.exec("ALTER TABLE telegramBots ADD COLUMN activated INTEGER");
    db.prepare(
      "UPDATE telegramBots SET policyVersion=2,data=?,activated=200,activations=?,offset=123",
    ).run(
      JSON.stringify({ ...old, enabled, status: enabled ? "polling" : "disabled" }),
      JSON.stringify({ [agentId]: 100, [other]: 300 }),
    );
    db.prepare("INSERT INTO telegramReceipts VALUES(?,122,NULL)").run(botId);
    for (let i = 0; i < 2; i++) {
      f.reopen();
      const { bots } = f.store,
        b = bots.get(botId),
        row = bots.row(botId);
      expect(b).not.toHaveProperty("enabled");
      expect(b.status).toBe(enabled ? "connecting" : "idle");
      expect(b.connections).toEqual(
        old.connections.map((c) => ({ ...c, enabled: enabled && c.enabled })),
      );
      expect(row).toMatchObject({ policyVersion: 3, offset: 123 });
      expect(JSON.parse(row.activations)).toEqual(enabled ? { [agentId]: 200, [other]: 300 } : {});
      expect(bots.token(botId)).toBe("1:token");
      expect(bots.db.prepare("SELECT updateId FROM telegramReceipts").all()).toEqual([
        { updateId: 122 },
      ]);
      expect(assignments(b.connections).owner(f.message())?.agentId).toBe(paused);
      expect(f.receive()).toBeUndefined();
      expect(access(b, f.message({ topicId: "8" }), "10")?.agentId).toBe(
        enabled ? other : undefined,
      );
      if (!enabled) expect(f.receive({ topicId: "8" })).toBeUndefined();
      expect(f.send).not.toHaveBeenCalled();
    }
  },
);

it("rolls back all rows and schema changes on an invalid second policy", () => {
  const { file, old } = fixture();
  const db = new DatabaseSync(file);
  try {
    db.exec(
      "INSERT INTO telegramBots VALUES('bad','2','sensitive invalid data','secret',1,NULL,NULL,NULL)",
    );
    expect(() => new Store(file)).toThrow(/^Telegram settings upgrade failed\./);
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE name LIKE 'telegramManag%' OR name='telegramRotations'",
        )
        .all(),
    ).toEqual([]);
    expect(db.prepare("SELECT data FROM telegramBots WHERE account='9'").get()?.data).toBe(
      JSON.stringify(old),
    );
    expect(
      db
        .prepare("SELECT 1 FROM pragma_table_info('telegramBots') WHERE name='policyVersion'")
        .get(),
    ).toBeUndefined();
    expect(db.prepare("SELECT state FROM telegramDiscoveries").get()?.state).toBe("waiting");
  } finally {
    db.close();
  }
});

import { Telegram } from "./polling";
it.each([false, true])(
  "reconciles an interrupted rotation once across two restarts (edited: %s)",
  async (edited) => {
    const f = await setup();
    const { bots } = f.store;
    const { botId, revision } = f.b;
    const manager = await bots.create("2:manager");
    bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?,'10',1)").run(botId, manager.botId);
    bots.db
      .prepare("INSERT INTO telegramRotations VALUES(?,'interrupted',?,?,1)")
      .run(botId, revision, manager.botId);
    const request = bots.discovery.startDirectory(botId, { revision, kind: "user" });
    if (edited) f.update(f.settings);
    f.fake.mockClear();
    for (let i = 0; i < 2; i++) {
      f.reopen();
      const current = f.store.bots;
      expect(current.managers.entry(botId)).toMatchObject({
        revision: revision + 1,
        managedBy: { userChanged: true },
      });
      expect(current.token(botId)).toBe("1:token");
      expect(current.db.prepare("SELECT * FROM telegramRotations").all()).toEqual([]);
      expect(current.discovery.getDirectory(botId, request.id).state).toBe("cancelled");
      await expect(current.rotateToken(botId, revision, 1)).rejects.toMatchObject({
        code: "telegram_bot_changed",
      });
    }
    expect(f.fake).not.toHaveBeenCalled();
  },
);

it("replays management receipts across upgrades and rotates without disturbing a manual bot", async () => {
  const f = await setup(),
    manual = f.b.botId;
  const oldChat = f.start();
  f.ready(oldChat);
  f.progress(oldChat, { kind: "stopped", reason: "end_turn" });
  beforeManagement(f.store.bots.db);
  f.reopen();
  let mode = false,
    credential = "3:initial";
  const updates: unknown[] = [];
  const settings: unknown[] = [],
    methods = new Set<string>();
  let revocations = 0;
  f.fake.mockImplementation(async (url, init) => {
    const path = url as string,
      method = path.split("/").at(-1)!;
    const id = Number(path.match(/bot(\d+):/)![1]);
    methods.add(method);
    let result: unknown = true;
    if (method === "getMe")
      result = {
        id,
        is_bot: true,
        username: id === 3 ? "child_bot" : "test_bot",
        can_manage_bots: id === 2 && mode,
      };
    if (method === "getWebhookInfo") result = { url: "" };
    if (method === "getUpdates") result = id === 2 ? updates.splice(0) : [];
    if (method === "setMySettings") {
      const body = JSON.parse(init?.body as string);
      settings.push(body);
      mode = body.can_manage_bots;
    }
    if (method === "getManagedBotToken") result = credential;
    if (method === "replaceManagedBotToken") {
      revocations++;
      if (revocations === 1) throw Error("lost response");
      result = credential = "3:latest";
    }
    return Response.json({ ok: true, result });
  });
  const manager = (await f.store.bots.create("2:manager")).botId;
  let reader = new Telegram(f.store, f.sessions);
  const ready = () => expect.poll(() => f.store.bots.managers.entry(manager).status).toBe("ready");
  function restart() {
    reader.close();
    f.reopen();
    reader = new Telegram(f.store, f.sessions);
  }
  try {
    await f.store.bots.managers.mode(manager, 1, true);
    await ready();
    const input = { revision: 2, name: "Child", username: "Child_Bot" };
    const { requestId } = await f.store.bots.requests.start(manager, input);
    const event = (update_id: number, id: number) => ({
      update_id,
      managed_bot: {
        user: { id, is_bot: false },
        bot: { id: 3, is_bot: true, username: "child_bot" },
      },
    });
    updates.push(event(42, 55));
    await expect.poll(() => f.store.bots.requests.get(manager, requestId).state).toBe("matched");
    updates.push(event(42, 66));
    restart();
    await ready();
    const { bots } = f.store;
    await expect(bots.requests.start(manager, input)).rejects.toMatchObject({
      code: "telegram_managed_request_conflict",
    });
    const child = await bots.requests.confirm(manager, requestId, {
      revision: 2,
      creatorUserId: "55",
      telegramBotId: "3",
    });
    await expect(bots.create("3:initial")).rejects.toMatchObject({ code: "telegram_bot_exists" });
    f.connectAgent(f.agent.agentId, child.botId);
    f.update(f.settings, f.agent.agentId, child.botId, true);
    const newChat = f.start({}, child.botId);
    f.ready(newChat);
    f.progress(newChat, { kind: "stopped", reason: "end_turn" });
    await expect(bots.rotateToken(child.botId, 3, 2)).rejects.toMatchObject({
      code: "telegram_rotation_uncertain",
    });
    updates.push(event(43, 66));
    await expect.poll(() => bots.managers.entry(child.botId).managedBy?.userChanged).toBe(true);
    restart();
    await ready();
    const next = f.store.bots;
    updates.push(event(42, 55), event(43, 66), event(44, 66));
    await expect.poll(() => next.row(manager).offset).toBe(45);
    expect(next.managers.entry(child.botId)).toMatchObject({
      revision: 5,
      managedBy: { reportedUserId: "66", userChanged: true },
    });
    await expect(next.rotateToken(child.botId, 4, 2)).rejects.toMatchObject({
      code: "telegram_bot_changed",
    });
    await next.rotateToken(child.botId, 5, 2);
    expect(next.token(child.botId)).toBe("3:latest");
    expect(next.token(manual)).toBe("1:token");
    expect(next.token(manager)).toBe("2:manager");
    expect(next.managers.entry(child.botId).managedBy?.userChanged).toBe(true);
    expect(f.pair(f.agent.agentId, child.botId).enabled).toBe(false);
    expect(f.pair().enabled).toBe(true);
    for (const id of [oldChat, newChat])
      expect(f.store.history.conversation(id).messages[0].text).toBe("hello");
    expect(revocations).toBe(2);
    expect(settings).toEqual([{ can_manage_bots: true }]);
    expect(
      [...methods].filter(
        (m) => m.startsWith("set") && m !== "setMySettings" && m !== "setMessageReaction",
      ),
    ).toEqual([]);
  } finally {
    reader.close();
  }
});

it("preserves active history, review and a paused connection across uncertainty, 401, restart and a fresh rotation", async () => {
  const f = await setup();
  const { bots } = f.store,
    id = f.b.botId;
  const manager = (await bots.create("2:manager")).botId;
  bots.db.prepare("INSERT INTO telegramManagers VALUES(?,1,NULL)").run(manager);
  bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?,'10',0)").run(id, manager);
  const paused = f.another();
  f.connectAgent(paused);
  const before = f.exception(paused, "8", false);
  const chat = f.start();
  f.ready(chat);
  const permissionId = crypto.randomUUID();
  f.progress(chat, {
    kind: "permission",
    permission: {
      permissionId,
      expiresAt: Date.now() + 60000,
      tool: { toolCallId: "tool", title: "Test" },
      options: [{ optionId: "no", kind: "reject_once", name: "No" }],
    },
  });
  let rejected = false,
    revocations = 0,
    lookups = 0;
  f.fake.mockImplementation(async (url) => {
    const path = url as string,
      method = path.split("/").at(-1);
    const parent = path.includes("bot2:");
    let result: unknown = { message_id: 1 };
    if (method === "getMe")
      result = { is_bot: true, id: parent ? 2 : 1, username: "test_bot", can_manage_bots: parent };
    if (method === "getWebhookInfo") result = { url: "" };
    if (method === "getUpdates") {
      if (rejected && path.includes("1:token/"))
        return Response.json({ ok: false, error_code: 401 });
      result = [];
    }
    if (method === "replaceManagedBotToken") {
      revocations++;
      if (revocations === 1) throw Error("lost");
      result = "1:fresh";
    }
    if (method === "getManagedBotToken") {
      lookups++;
      result = "1:current";
    }
    return Response.json({ ok: true, result });
  });
  const continuity = (revision: number) => {
    const { bots, reviews, history, routes } = f.store;
    expect(bots.get(id)).toMatchObject({ revision, connections: before.connections });
    expect(f.pair(paused).enabled).toBe(false);
    expect(bots.managers.entry(id).managedBy).toEqual({
      managerBotId: manager,
      reportedUserId: "10",
      userChanged: false,
    });
    expect(routes.allowed(chat)).toBe(true);
    expect(history.conversation(chat).messages[0].text).toBe("hello");
    expect(reviews.get(permissionId)).toMatchObject({ state: "pending", revision });
    expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.start")).toHaveLength(1);
  };
  let reader = new Telegram(f.store, f.sessions);
  try {
    await expect.poll(() => bots.managers.entry(manager).status).toBe("ready");
    await expect(bots.rotateToken(id, before.revision, 1)).rejects.toMatchObject({
      code: "telegram_rotation_uncertain",
    });
    await expect.poll(() => bots.get(id).status).toBe("polling");
    expect(lookups).toBe(0);
    expect(revocations).toBe(1);
    continuity(before.revision + 1);
    rejected = true;
    await expect.poll(() => bots.token(id)).toBe("1:current");
    expect(lookups).toBe(1);
    expect(revocations).toBe(1);
    continuity(before.revision + 2);
    reader.close();
    f.reopen();
    reader = new Telegram(f.store, f.sessions);
    const next = f.store.bots;
    await expect.poll(() => next.managers.entry(manager).status).toBe("ready");
    continuity(before.revision + 2);
    await expect(next.rotateToken(id, before.revision, 1)).rejects.toMatchObject({
      code: "telegram_bot_changed",
    });
    expect(revocations).toBe(1);
    await next.rotateToken(id, next.get(id).revision, next.get(manager).revision);
    await expect.poll(() => next.get(id).status).toBe("polling");
    expect(next.token(id)).toBe("1:fresh");
    expect(revocations).toBe(2);
    expect(lookups).toBe(1);
    continuity(before.revision + 3);
  } finally {
    reader.close();
  }
});
