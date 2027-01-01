import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vite-plus/test";
import { Store } from "../store";
import { newConnection, type Bot } from "./policy";

it("keeps the edit revision and settings separate from storage version and activation times", () => {
  const dir = mkdtempSync(join(tmpdir(), "telegram-schema-")),
    file = join(dir, "test.db");
  let store = new Store(file);
  onTestFinished(() => {
    store.close();
    rmSync(dir, { recursive: true });
  });
  const c = newConnection(crypto.randomUUID());
  c.enabled = true;
  c.settings.groups = [
    {
      chatId: "-5",
      topicScope: "all",
      response: "addressed",
      audience: { kind: "everyone" },
      topics: [{ topicId: "general", audience: { kind: "selected", users: [] } }],
    },
  ];
  const saved: Bot = {
    botId: crypto.randomUUID(),
    identity: { id: "9", usernames: ["bot"], privacy: null, privateTopics: false, canJoin: true },
    revision: 17,
    status: "connecting",
    diagnostic: null,
    connections: [c],
  };
  store.bots.db
    .prepare(
      "INSERT INTO telegramBots(botId,account,data,secret,generation,activations) VALUES(?,?,?,'private',1,?)",
    )
    .run(saved.botId, "9", JSON.stringify(saved), JSON.stringify({ [c.agentId]: 30 }));
  function check() {
    for (const table of [
      "telegramManagers",
      "telegramManagedBots",
      "telegramManagedRequests",
      "telegramRotations",
      "telegramLive",
      "telegramBlocks",
      "telegramToolLines",
      "telegramParts",
    ])
      expect(store.bots.db.prepare(`SELECT * FROM ${table}`).all()).toEqual([]);
    const row = store.bots.row(saved.botId);
    expect(row.policyVersion).toBe(3);
    expect(store.bots.activated(row, c.agentId)).toBe(30);
    expect(store.bots.list()).toEqual([saved]);
    expect(store.bots.get(saved.botId)).toEqual(saved);
  }
  check();
  store.close();
  store = new Store(file);
  check();
});
