import { account } from "./bots";
import { botAccount, connectionRecord, assignmentSummary } from "../resources";
import { expect, it, vi } from "vite-plus/test";
import { setup } from "./fixture";
import { assignments, defaults, newConnection, type Settings } from "./policy";

it("manages the bot independently of pair activation, availability and removal", async () => {
  const f = await setup(),
    { bots, history } = f.store;
  const { botId } = await bots.create("2:new"),
    agentId = f.another();
  expect(bots.get(botId)).toMatchObject({ connections: [], status: "idle" });
  expect(JSON.parse(bots.row(botId).data)).not.toHaveProperty("enabled");
  const pair = bots.connect(agentId, botId, 1);
  expect(pair.connections).toEqual([newConnection(agentId)]);
  expect(() => bots.connect(agentId, botId, 2)).toThrow(/already/);
  const a = f.another();
  history.transaction(() => history.invalidate(a, "runtime_deleted"));
  expect(() => f.connectAgent(a, botId)).toThrow(/Repair/);
  expect(() => f.connectAgent(crypto.randomUUID(), botId)).toThrow(/agent/i);
  const on = bots.update(agentId, botId, { revision: 2, enabled: true });
  expect(on.status).toBe("connecting");
  expect(on.connections[0].settings.private.enabled).toBe(false);
  expect(on.connections[0].enabled).toBe(true);
  const rotated = await bots.edit(botId, { revision: 3, token: "2:rotated" });
  expect(rotated.connections).toEqual(on.connections);
  history.deleteAgent(agentId);
  expect(() => bots.listConnections(agentId)).toThrow(/agent/i);
  expect(() => bots.update(agentId, botId, { revision: 4, settings: defaults() })).toThrow(
    /agent/i,
  );
  expect(() => bots.update(agentId, botId, { revision: 4, enabled: true })).toThrow(/agent/i);
  expect(bots.connection(agentId, botId).enabled).toBe(true);
  const off = bots.update(agentId, botId, { revision: 4, enabled: false });
  expect(off.status).toBe("idle");
  expect(off.connections[0].enabled).toBe(false);
  const empty = bots.disconnect(agentId, botId, 5);
  expect(empty.connections).toEqual([]);
  expect(bots.token(botId)).toBe("2:rotated");
  expect(() => bots.update(agentId, botId, { revision: 6, enabled: true })).toThrow(
    /not connected/,
  );
  expect(bots.get(f.b.botId)).toEqual(f.b);
});

it("commits private, All topics and exact transfers once, preserving unrelated grants", async () => {
  const f = await setup(),
    { bots } = f.store,
    { botId } = f.b;
  const from = f.agent.agentId,
    to = f.another(),
    third = f.another();
  f.connectAgent(to);
  f.connectAgent(third);
  const group = { ...f.settings.groups[0], topics: [{ topicId: "general" }, { topicId: "8" }] };
  const { revision } = f.update({ ...f.settings, groups: [group] });
  const settings = {
    ...f.settings,
    private: { enabled: true, users: ["10"] },
    groups: [{ ...group, topics: [{ topicId: "8" }] }],
  };
  const moves = [
    { kind: "private", userId: "10", fromAgentId: from },
    { kind: "all", chatId: "-5", fromAgentId: from },
    { kind: "topic", chatId: "-5", topicId: "8", fromAgentId: from },
  ] as const satisfies readonly import("./policy").Move[];
  const saved = bots.row(botId);
  const notify = vi.fn(
    () => assignments(bots.get(botId).connections).owner(f.message({ topicId: "8" }))?.agentId,
  );
  bots.changed = notify;
  for (const invalid of [
    [...moves, moves[0]],
    [{ ...moves[0], fromAgentId: to }],
    [moves[0], { ...moves[2], fromAgentId: third }],
    [{ ...moves[2], topicId: "general" }],
  ]) {
    expect(() => bots.update(to, botId, { revision, settings, moves: invalid })).toThrow();
    expect(bots.row(botId)).toEqual(saved);
  }
  expect(() =>
    bots.update(to, botId, { revision, settings, moves: [{ ...moves[2], fromAgentId: third }] }),
  ).toThrow(
    expect.objectContaining({
      code: "telegram_assignment_conflict",
      conflict: { kind: "topic", chatId: "-5", topicId: "8", ownerId: from, agentId: to },
    }),
  );
  expect(() =>
    bots.update(to, botId, {
      revision,
      settings: { ...settings, groups: [{ ...group, topics: [{ topicId: "9" }] }] },
      moves: [{ ...moves[2], topicId: "9" }],
    }),
  ).toThrow(expect.objectContaining({ code: "invalid_request" }));
  expect(notify).not.toHaveBeenCalled();
  const next = bots.update(to, botId, { revision, settings, moves: [...moves] });
  expect(next.revision).toBe(revision + 1);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveReturnedWith(to);
  expect(bots.row(botId).secret).toBe(saved.secret);
  expect(f.pair().settings).toEqual({
    ...f.settings,
    private: { enabled: true, users: ["20"] },
    groups: [{ ...group, topicScope: "selected", topics: [{ topicId: "general" }] }],
  });
  expect(f.pair(to).settings).toEqual(settings);
  expect(f.pair(third).settings).toEqual(defaults());
});
it("serializes claims and keeps a conflicting discovery unconsumed", async () => {
  const f = await setup(),
    { bots } = f.store,
    { botId } = f.b;
  const agentId = f.another(),
    { revision } = f.connectAgent(agentId);
  const settings = { ...f.settings, private: { enabled: true, users: ["10", "20", "55"] } };
  const saved = f.update({ ...defaults(), private: { enabled: false, users: ["55"] } }, agentId);
  expect(() => bots.update(f.agent.agentId, botId, { revision, settings })).toThrow(/changed/);
  const d = bots.discovery.start(botId, {
    revision: saved.revision,
    kind: "user",
    agentId: f.agent.agentId,
  });
  bots.discovery.observe(
    saved,
    f.message({
      private: true,
      chatId: "55",
      senderId: "55",
      command: "connect",
      argument: d.command.split(" ")[1],
    }),
  );
  const before = bots.row(botId);
  expect(() =>
    bots.update(f.agent.agentId, botId, { revision: saved.revision, settings, discoveryId: d.id }),
  ).toThrow(
    expect.objectContaining({
      code: "telegram_assignment_conflict",
      conflict: { kind: "private", userId: "55", ownerId: agentId, agentId: f.agent.agentId },
    }),
  );
  expect(bots.discovery.get(f.agent.agentId, botId, d.id).state).toBe("matched");
  expect(bots.row(botId)).toEqual(before);
});

it("rejects mismatched, expanded, unrelated and revoked detection confirmations", async () => {
  const f = await setup(),
    { bots } = f.store,
    { botId } = f.b;
  const agentId = f.another(),
    b = f.connectAgent(agentId),
    { revision } = b;
  const d = bots.discovery.start(botId, { agentId, revision, kind: "topic" });
  bots.discovery.observe(b, f.message({ command: "connect", argument: d.command.split(" ")[1] }));
  const settings: Settings = {
    ...defaults(),
    groups: [{ ...f.settings.groups[0], topicScope: "selected", topics: [{ topicId: "general" }] }],
  };
  const other = await f.addBot("2:new");
  f.connectAgent(agentId, other.botId);
  expect(() => bots.discovery.get(agentId, other.botId, d.id)).toThrow(/Detection/);
  expect(() => bots.discovery.cancel(agentId, other.botId, d.id)).toThrow(/Detection/);
  const confirm = (id = agentId, input: Partial<import("../resources").ConnectionEdit> = {}) =>
    bots.update(id, botId, { revision, settings, discoveryId: d.id, ...input });
  for (const attempt of [
    () => confirm(f.agent.agentId),
    () => confirm(agentId, { settings: { ...settings, busy: "queue" } }),
    () =>
      confirm(agentId, { moves: [{ kind: "all", fromAgentId: f.agent.agentId, chatId: "-5" }] }),
    () => confirm(agentId, { enabled: true }),
    () =>
      confirm(agentId, {
        settings: {
          ...settings,
          groups: [{ ...settings.groups[0], chatId: "-6", topicScope: "all" }],
        },
      }),
  ]) {
    expect(attempt).toThrow(/Detection/);
    expect(bots.discovery.get(agentId, botId, d.id).state).toBe("matched");
  }
  bots.discovery.cancel(agentId, botId, d.id);
  expect(() => confirm()).toThrow(/Detection/);
  expect(bots.get(botId)).toEqual(b);
});

it("projects accounts, agent records and disabled reservations independently", async () => {
  const f = await setup(),
    { bots } = f.store;
  const second = await bots.create("2:new"),
    other = f.another();
  expect(botAccount.parse(account(second))).toEqual({
    botId: second.botId,
    revision: 1,
    identity: second.identity,
    status: "idle",
    diagnostic: null,
    connectedAgentIds: [],
  });
  expect(bots.listConnections(other)).toEqual([]);
  f.connectAgent(f.agent.agentId, second.botId);
  f.connectAgent(other);
  const shared = f.update(
    {
      ...defaults(),
      private: { enabled: false, users: ["55"] },
      groups: [
        {
          ...f.settings.groups[0],
          topicScope: "selected",
          topics: [{ topicId: "general", audience: { kind: "selected", users: [] } }],
        },
      ],
    },
    other,
  );
  const rotated = await bots.edit(shared.botId, {
    revision: shared.revision,
    token: "1:replacement",
  });
  expect(botAccount.parse(account(rotated)).connectedAgentIds).toEqual([f.agent.agentId, other]);
  const records = bots.listConnections(f.agent.agentId).map((c) => connectionRecord.parse(c));
  expect(records).toEqual([f.pair(), f.pair(f.agent.agentId, second.botId)]);
  expect(records[0]).toEqual({
    ...shared.connections[0],
    botId: f.b.botId,
    revision: rotated.revision,
  });
  expect(records[1].settings).toEqual(defaults());
  const summary = assignmentSummary.parse(bots.summary(shared.botId));
  expect(summary.assignments.filter((a) => a.ownerId === other)).toEqual([
    {
      kind: "private",
      userId: "55",
      ownerId: other,
      enabled: false,
      privateEnabled: false,
      audience: { kind: "selected", users: ["55"] },
    },
    {
      kind: "topic",
      chatId: "-5",
      topicId: "general",
      ownerId: other,
      enabled: false,
      audience: { kind: "selected", users: [] },
    },
  ]);
  expect(JSON.stringify([account(rotated), records, summary])).not.toMatch(
    /replacement|:token|activations|secret|generation|offset/,
  );
  expect(bots.get(shared.botId)).toEqual(rotated);
});

async function linked() {
  const f = await setup(),
    { bots } = f.store,
    id = f.b.botId;
  let outcome = "ok",
    during = () => {};
  const writes: unknown[] = [];
  f.fake.mockImplementation(async (url, init) => {
    const path = url as string;
    if (path.endsWith("replaceManagedBotToken")) {
      writes.push(JSON.parse(init?.body as string));
      during();
      if (outcome === "timeout") throw Error(path);
      if (outcome === "refused") return Response.json({ ok: false, error_code: 403 });
      return Response.json({ ok: true, result: outcome === "unchanged" ? "1:token" : "1:rotated" });
    }
    if (path.endsWith("getManagedBotToken")) {
      during();
      return Response.json({ ok: true, result: outcome === "unchanged" ? "1:token" : "1:current" });
    }
    return Response.json({
      ok: true,
      result: {
        is_bot: true,
        id: path.includes("bot2:") || outcome === "wrong" ? 2 : 1,
        username: "test_bot",
        can_manage_bots: true,
      },
    });
  });
  const manager = (await bots.create("2:manager")).botId;
  const { revision } = await bots.managers.mode(manager, 1, true);
  bots.managers.health(manager, null);
  bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?,'10',0)").run(id, manager);
  f.fake.mockClear();
  const rotate = () => bots.rotateToken(id, f.b.revision, revision);
  return {
    f,
    bots,
    id,
    manager,
    revision,
    rotate,
    methods: () => f.fake.mock.calls.map(([url]) => (url as string).split("/").at(-1)),
    writes,
    simulate: (result: string, fn = () => {}) => {
      outcome = result;
      during = fn;
    },
  };
}
it("checks both revisions, serializes rotations and clears only a definite rejection", async () => {
  const { f, bots, id, manager, revision, rotate, writes, simulate, methods } = await linked();
  for (const [a, b] of [
    [1, revision],
    [f.b.revision, 1],
  ])
    await expect(bots.rotateToken(id, a, b)).rejects.toMatchObject({
      code: "telegram_bot_changed",
    });
  bots.managers.reset(manager);
  await expect(rotate()).rejects.toMatchObject({ code: "telegram_manager_unavailable" });
  bots.managers.health(manager, null);
  expect(methods()).toEqual([]);
  simulate("refused");
  await expect(rotate()).rejects.toMatchObject({ code: "telegram_manager_unavailable" });
  expect(methods()).toEqual(["getMe", "replaceManagedBotToken"]);
  expect(bots.token(id)).toBe("1:token");
  expect(bots.get(id)).toEqual(f.b);
  f.fake.mockClear();
  writes.length = 0;
  simulate("ok");
  const results = await Promise.allSettled([rotate(), rotate()]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(bots.token(id)).toBe("1:rotated");
  expect(bots.token(manager)).toBe("2:manager");
  await expect(rotate()).rejects.toMatchObject({ code: "telegram_bot_changed" });
  expect(writes).toEqual([{ user_id: 1 }]);
  expect(methods()).toEqual(["getMe", "replaceManagedBotToken", "getMe"]);
  expect(bots.get(id).revision).toBe(f.b.revision + 1);
  expect(bots.get(manager).revision).toBe(revision);
});

it.each(["unchanged", "wrong"])("does not confirm a %s rotation result", async (cause) => {
  const { bots, id, rotate, methods, simulate } = await linked();
  simulate(cause);
  await expect(rotate()).rejects.toMatchObject({ code: "telegram_rotation_uncertain" });
  expect(bots.token(id)).toBe("1:token");
  expect(methods()).toEqual([
    "getMe",
    "replaceManagedBotToken",
    ...(cause === "wrong" ? ["getMe"] : []),
  ]);
});
it.each(["timeout", "commit", "delete", "changed", "manager removed"])(
  "retires the attempted revision once after %s",
  async (cause) => {
    const { f, bots, id, manager, revision, rotate, writes, simulate, methods } = await linked();
    simulate(cause, () => {
      if (cause === "commit")
        bots.db.exec(
          "CREATE TRIGGER fail BEFORE UPDATE OF secret ON telegramBots BEGIN SELECT RAISE(ABORT,'fail'); END",
        );
      if (cause === "delete") bots.remove(id);
      if (cause === "manager removed") bots.remove(manager);
      if (cause === "changed") f.update(f.settings);
    });
    bots.db.prepare("UPDATE telegramBots SET offset=42 WHERE botId=?").run(id);
    await expect(rotate()).rejects.toMatchObject({ code: "telegram_rotation_uncertain" });
    expect(bots.db.prepare("SELECT * FROM telegramRotations").all()).toEqual([]);
    expect(writes).toEqual([{ user_id: 1 }]);
    if (cause === "delete") {
      expect(bots.list()).toHaveLength(1);
      return;
    }
    expect(bots.get(id).revision).toBe(f.b.revision + 1);
    expect(bots.token(id)).toBe("1:token");
    if (cause === "manager removed") {
      expect(bots.managers.entry(id).managedBy).toBeNull();
      return;
    }
    if (cause === "commit") bots.db.exec("DROP TRIGGER fail");
    simulate("ok");
    await expect(rotate()).rejects.toMatchObject({ code: "telegram_bot_changed" });
    f.reopen();
    f.reopen();
    const next = f.store.bots;
    next.managers.health(manager, null);
    await expect(next.rotateToken(id, f.b.revision, revision)).rejects.toMatchObject({
      code: "telegram_bot_changed",
    });
    await next.rotateToken(id, f.b.revision + 1, revision);
    expect(next.row(id).offset).toBe(42);
    expect(next.token(id)).toBe("1:rotated");
    expect(writes).toEqual([{ user_id: 1 }, { user_id: 1 }]);
    expect(methods()).not.toContain("getManagedBotToken");
  },
);

it("blocks linked PATCH before verification and rechecks the link before commit", async () => {
  const { f, bots, id, manager, methods } = await linked();
  const edit = { revision: f.b.revision, token: "1:manual" };
  const before = bots.row(id);
  for (const diagnostic of [null, "Unavailable"]) {
    bots.managers.health(manager, diagnostic);
    await expect(bots.edit(id, edit)).rejects.toMatchObject({ code: "telegram_bot_managed" });
  }
  expect(methods()).toEqual([]);
  expect(bots.row(id)).toEqual(before);
  await bots.edit(manager, { revision: 2, token: "2:manual" });
  expect(bots.managers.entry(id).managedBy?.managerBotId).toBe(manager);
  bots.db.prepare("DELETE FROM telegramManagedBots WHERE botId=?").run(id);
  const pending = bots.edit(id, edit);
  bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?,'10',0)").run(id, manager);
  await expect(pending).rejects.toMatchObject({ code: "telegram_bot_managed" });
  expect(bots.row(id)).toEqual(before);
  bots.remove(manager);
  await bots.edit(id, edit);
  expect(bots.token(id)).toBe(edit.token);
});

it("coalesces a rejected generation and installs the verified current token without revocation", async () => {
  const { f, bots, id, methods } = await linked();
  const sync = () => bots.synchronize(f.b, 1, new AbortController().signal);
  const [a, b] = await Promise.all([sync(), sync()]);
  expect(a).toEqual(b);
  expect(a.revision).toBe(f.b.revision + 1);
  expect(bots.token(id)).toBe("1:current");
  expect(bots.row(id).secret).not.toContain("1:current");
  await expect(sync()).rejects.toMatchObject({ code: "telegram_bot_changed" });
  expect(methods()).toEqual(["getManagedBotToken", "getMe"]);
});

it.each([
  "unchanged",
  "wrong",
  "unlink",
  "manager edit",
  "child edit",
  "lost demand",
  "abort",
  "storage",
])("discards synchronization after %s", async (cause) => {
  const { f, bots, id, manager, methods, simulate } = await linked();
  const controller = new AbortController();
  simulate(cause, () => {
    if (cause === "unlink") bots.remove(manager);
    if (cause === "manager edit") f.connectAgent(f.agent.agentId, manager);
    if (cause === "child edit") f.update(f.settings);
    if (cause === "lost demand") f.update(f.settings, f.agent.agentId, id, false);
    if (cause === "abort") controller.abort();
    if (cause === "storage")
      bots.db.exec(
        "CREATE TRIGGER fail BEFORE UPDATE OF secret ON telegramBots BEGIN SELECT RAISE(ABORT,'fail'); END",
      );
  });
  await expect(bots.synchronize(f.b, 1, controller.signal)).rejects.toThrow();
  expect(bots.token(id)).toBe("1:token");
  expect(bots.row(id).generation).toBe(1);
  expect(methods()).not.toContain("replaceManagedBotToken");
});

it.each([true, false])(
  "lets rotation win over synchronization (rotation first: %s)",
  async (first) => {
    const { f, bots, id, rotate, methods } = await linked();
    const sync = () => bots.synchronize(f.b, 1, new AbortController().signal);
    const [a, b] = first ? [rotate(), sync()] : [sync(), rotate()];
    const results = await Promise.allSettled([a, b]);
    expect(results[first ? 0 : 1].status).toBe("fulfilled");
    expect(results[first ? 1 : 0].status).toBe("rejected");
    expect(bots.token(id)).toBe("1:rotated");
    expect(methods().filter((m) => m === "getManagedBotToken")).toHaveLength(first ? 0 : 1);
    expect(methods().filter((m) => m === "replaceManagedBotToken")).toHaveLength(1);
  },
);

it("does not clear another attempt on a late completion", async () => {
  const { bots, id, rotate, simulate } = await linked();
  simulate("ok", () => bots.db.exec("UPDATE telegramRotations SET operationId='newer'"));
  await expect(rotate()).rejects.toMatchObject({ code: "telegram_rotation_uncertain" });
  expect(bots.token(id)).toBe("1:token");
  expect(bots.db.prepare("SELECT operationId FROM telegramRotations").get()).toEqual({
    operationId: "newer",
  });
});

it("fences stale submissions even when retiring the revision fails", async () => {
  const { f, bots, id, rotate, simulate, writes } = await linked();
  simulate("timeout");
  bots.db.exec(
    "CREATE TRIGGER fail BEFORE UPDATE ON telegramBots BEGIN SELECT RAISE(ABORT,'fail'); END",
  );
  await expect(rotate()).rejects.toMatchObject({ code: "telegram_rotation_uncertain" });
  await expect(rotate()).rejects.toMatchObject({ code: "telegram_bot_changed" });
  expect(writes).toHaveLength(1);
  bots.db.exec("DROP TRIGGER fail");
  f.reopen();
  expect(f.store.bots.get(id).revision).toBe(f.b.revision + 1);
});
