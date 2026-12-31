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
