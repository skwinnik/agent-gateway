import { expect, test } from "vite-plus/test";
import { setup } from "./fixture";
import { readDirectory } from "./directory";

test("only the first matching topic in the requested group can be saved, once", async () => {
  const t = await setup(),
    { bots } = t.store,
    d = bots.discovery,
    { botId, revision } = t.b;
  const other = await bots.create("2:other");
  const challenge = d.startDirectory(botId, { kind: "topic", chatId: "-5", revision });
  const m = t.message({
    command: "connect",
    argument: challenge.command.split(" ")[1],
    chatName: "Team",
    topicId: "8",
    topicName: "Builds",
  });
  d.observe(other, m);
  d.observe(t.b, { ...m, chatId: "-6" });
  d.observe(t.b, { ...m, topicId: "root" });
  expect(d.getDirectory(botId, challenge.id).state).toBe("waiting");
  d.observe(t.b, m);
  d.observe(t.b, { ...m, topicId: "9" });
  expect(() => d.getDirectory(other.botId, challenge.id)).toThrow(/Detection/);
  expect(() => d.cancelDirectory(other.botId, challenge.id)).toThrow(/Detection/);
  expect(() => d.confirmDirectory(botId, challenge.id, revision + 1)).toThrow(/Detection/);
  expect(readDirectory(bots.db).groups).toEqual([]);
  const results = await Promise.allSettled(
    [1, 2].map(async () => d.confirmDirectory(botId, challenge.id, revision)),
  );
  expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  expect(readDirectory(bots.db)).toEqual({
    users: [],
    groups: [{ chatId: "-5", name: "Team", topics: [{ topicId: "8", name: "Builds" }] }],
  });
  expect(bots.get(botId)).toEqual(t.b);
});

test("connection and directory challenges cannot authorize each other and share a limit", async () => {
  const t = await setup(),
    { bots } = t.store,
    d = bots.discovery,
    { botId, revision } = t.b,
    agentId = t.agent.agentId;
  const a = d.start(botId, { agentId, revision, kind: "user" }),
    b = d.startDirectory(botId, { revision, kind: "user" });
  for (const v of [a, b])
    d.observe(
      t.b,
      t.message({ private: true, command: "connect", argument: v.command.split(" ")[1] }),
    );
  expect(() => d.confirmDirectory(botId, a.id, revision)).toThrow(/Detection/);
  expect(() =>
    bots.update(agentId, botId, { revision, settings: t.settings, discoveryId: b.id }),
  ).toThrow(/Detection/);
  expect(() => d.cancel(agentId, botId, b.id)).toThrow(/Detection/);
  expect(d.get(agentId, botId, a.id).state).toBe("matched");
  expect(d.getDirectory(botId, b.id).state).toBe("matched");
  for (let i = 2; i < 20; i++) d.startDirectory(botId, { revision, kind: "user" });
  expect(() => d.start(botId, { agentId, revision, kind: "group" })).toThrow(/Detection/);
  expect(() => d.startDirectory(botId, { revision, kind: "user" })).toThrow(/Detection/);
});

test("expiry, cancellation, changed revision and storage failure cannot apply a candidate", async () => {
  const t = await setup(),
    { bots } = t.store,
    d = bots.discovery,
    { botId, revision } = t.b;
  function match() {
    const c = d.startDirectory(botId, { kind: "topic", revision });
    d.observe(t.b, t.message({ command: "connect", argument: c.command.split(" ")[1] }));
    return c;
  }
  const a = match();
  expect(a.expires - bots.now()).toBeCloseTo(300000, -3);
  bots.db.exec("UPDATE telegramDirectoryDiscoveries SET expires=0");
  expect(d.getDirectory(botId, a.id).state).toBe("expired");
  expect(() => d.confirmDirectory(botId, a.id, revision)).toThrow(/Detection/);
  const b = match();
  d.cancelDirectory(botId, b.id);
  expect(() => d.confirmDirectory(botId, b.id, revision)).toThrow(/Detection/);
  const c = match();
  bots.db.exec(
    "CREATE TRIGGER failSave BEFORE INSERT ON telegramTopics BEGIN SELECT RAISE(ABORT,'rollback'); END",
  );
  expect(() => d.confirmDirectory(botId, c.id, revision)).toThrow(/rollback/);
  expect(d.getDirectory(botId, c.id).state).toBe("matched");
  expect(readDirectory(bots.db).groups).toEqual([]);
  t.update(t.settings);
  expect(() => d.confirmDirectory(botId, c.id, revision)).toThrow(/Detection/);
});
