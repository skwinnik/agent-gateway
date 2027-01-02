import { expect, it } from "vite-plus/test";
import { setup } from "./fixture";
it("keys active history by bot, actual topic and chat, retaining author identity after restart", async () => {
  const f = await setup();
  const other = await f.addBot("2:example");
  const group = f.start();
  const ids = new Set([
    group,
    f.start({ topicId: "7" }),
    f.start({}, other.botId),
    ...["root", "1", "7"].map((topicId) => f.start({ chatId: "10", private: true, topicId })),
  ]);
  expect(ids.size).toBe(6);
  expect(f.send.mock.calls[0][0].params).toMatchObject({ text: "Telegram user 10\nhello" });
  f.ready(group);
  f.progress(group, { kind: "stopped", reason: "end_turn" });
  f.reopen();
  expect(f.start({ senderId: "20", sender: "Anna" })).toBe(group);
  expect(f.send.mock.calls.at(-1)?.[0].params).toMatchObject({ text: "Telegram user 20\nhello" });
  expect(f.store.history.conversation(group)).toMatchObject({
    source: "telegram",
    canSend: false,
    status: "read-only",
    messageCount: 2,
  });
});
it("never substitutes a broader target for an unavailable explicit agent", async () => {
  const f = await setup();
  const agent = f.store.history.createAgent({ ...f.agent, name: "other" });
  f.connectAgent(agent.agentId);
  f.exception(agent.agentId);
  f.store.history.deleteAgent(agent.agentId);
  expect(f.receive()).toEqual({ unavailable: true });
  expect(f.store.history.conversations()).toEqual([]);
});
it("promotes a revalidated FIFO head, pauses on failure and never resumes by reconnecting", async () => {
  const f = await setup(),
    id = f.start();
  f.ready(id);
  f.start({ senderId: "30", text: "revoked" });
  f.start({ senderId: "20", text: "second" });
  f.start({ text: "third" });
  f.start({ text: "fourth" });
  const settings = {
    ...f.settings,
    groups: [
      { ...f.settings.groups[0], audience: { kind: "selected" as const, users: ["10", "20"] } },
    ],
  };
  f.update(settings);
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  const second = f.store.routes.active(id)!;
  expect(f.store.routes.input(second.requestId)?.senderId).toBe("20");
  expect(f.store.turns.queue(id).map((q) => q.text)).toEqual(["third", "fourth"]);
  f.progress(id, { kind: "failed", code: "timeout" });
  f.sessions.disconnected(f.peer);
  f.sessions.connected(f.peer);
  expect(f.store.routes.active(id)).toBeUndefined();
  const [third, fourth] = f.store.turns.queue(id);
  f.store.turns.removeQueued(id, third.requestId);
  expect(() => f.sessions.resumeQueue(id, third.requestId)).toThrow();
  expect(f.sessions.resumeQueue(id, fourth.requestId).requestId).toBe(fourth.requestId);
  expect(f.start({ topicId: "50" })).not.toBe(id);
});
it.each(["disable", "remove", "move", "delete", "retarget", "rotate"])(
  "fences stale work on %s and preserves history",
  async (mode) => {
    const f = await setup(),
      id = f.start();
    f.ready(id);
    const other = f.start({ topicId: "50" }),
      permissionId = crypto.randomUUID();
    f.progress(id, {
      kind: "permission",
      permission: {
        permissionId,
        expiresAt: Date.now() + 10000,
        tool: { toolCallId: "tool", title: "Read" },
        options: [{ kind: "allow_once", optionId: "yes", name: "Yes" }],
      },
    });
    const row = f.store.routes.active(id)!;
    f.start({ text: "queued" });
    const bots = f.store.bots,
      bid = f.b.botId;
    if (mode === "disable")
      bots.update(f.agent.agentId, bid, { revision: f.b.revision, enabled: false });
    if (mode === "remove") bots.remove(bid);
    if (mode === "move") f.store.history.editAgent(f.agent, { ...f.agent, workspace: "/other" });
    if (mode === "delete") f.store.history.deleteAgent(f.agent.agentId);
    if (mode === "retarget") {
      const agentId = f.store.history.createAgent({ ...f.agent, name: "Other" }).agentId;
      f.connectAgent(agentId);
      f.exception(agentId);
      expect(f.start()).not.toBe(id);
      expect(f.start({ topicId: "50" })).toBe(other);
    }
    if (mode === "rotate") {
      await bots.edit(bid, { revision: f.b.revision, token: "1:rotated" });
      expect(f.start()).toBe(id);
      expect(f.store.turns.queue(id)).toHaveLength(2);
      expect(f.sessions.decide(id, row.turnId, permissionId, "yes").permissions).toEqual([]);
    } else {
      expect(f.store.turns.queue(id)).toEqual([]);
      expect(() => f.sessions.decide(id, row.turnId, permissionId, "yes")).toThrow();
      expect(f.store.history.conversation(id).messages[0].text).toBe("hello");
      expect(f.store.routes.allowed(id)).toBe(false);
    }
  },
);
it("scopes commands to the observed route and turn without creating history", async () => {
  const f = await setup();
  const command = (command: Incoming["command"], topicId = "general") =>
    f.store.routes.command(f.b.botId, f.message({ command, senderId: "20", topicId }));
  expect(command("status")).toContain("Idle");
  expect(command("queue")).toContain("empty");
  expect(f.store.history.conversations()).toEqual([]);
  const id = f.start();
  f.ready(id);
  const row = f.store.routes.active(id)!;
  f.start({ text: "secret body", messageId: "41", sender: "Anna\u00b7B" });
  f.start({ text: "next", messageId: "43", senderId: "20", sender: "Pavel" });
  expect(command("new")).toContain("Cannot");
  expect(command("stop", "8")).toContain("Idle");
  expect(command("stop")).toContain("pending");
  expect(command("queue")).toBe(
    "Waiting (paused)\n1. Anna\u00b7B (10)\n   Message 41\n2. Pavel (20)\n   Message 43",
  );
  expect(command("queue")).not.toContain("secret body");
  f.progress(id, { kind: "stopped", reason: "cancelled" });
  expect(command("new")).toContain("Cannot");
  f.store.turns.removeQueued(id, f.store.turns.head(id)!.requestId);
  f.store.turns.removeQueued(id, f.store.turns.head(id)!.requestId);
  expect(command("new")).toContain("next");
  const next = f.start();
  expect(next).not.toBe(id);
  expect(() => f.store.turns.cancel(id, row.turnId)).toThrow();
  expect(f.store.routes.active(next)).toBeDefined();
  expect(f.store.history.conversation(id).messages).toHaveLength(1);
});
import type { Incoming } from "./normalize";

it("retires every reassigned private thread while preserving unrelated sessions", async () => {
  const f = await setup();
  const threads = ["root", "12"].map((topicId) => ({ private: true, chatId: "10", topicId }));
  const ids = threads.map((m) => f.start(m));
  const other = f.start({ private: true, chatId: "20", senderId: "20" });
  for (const id of [...ids, other]) {
    f.ready(id);
    f.progress(id, { kind: "stopped", reason: "end_turn" });
  }
  const agentId = f.another(),
    { revision } = f.connectAgent(agentId);
  f.store.bots.update(agentId, f.b.botId, {
    revision,
    enabled: true,
    settings: { ...f.settings, groups: [], private: { enabled: true, users: ["10"] } },
    moves: [{ kind: "private", userId: "10", fromAgentId: f.agent.agentId }],
  });
  f.reopen();
  const session = (id: string) =>
    f.store.bots.db
      .prepare("SELECT sessionId FROM agentSessions WHERE conversationId=? AND retiredAt IS NULL")
      .get(id);
  for (const [i, id] of ids.entries()) {
    expect(f.store.routes.audit(id)).toMatchObject({
      retired: "route_changed",
      active: false,
      inputs: [{ text: "hello" }],
    });
    expect(session(id)).toBeUndefined();
    const next = f.start(threads[i]);
    expect(next).not.toBe(id);
    expect(f.store.routes.route(next)?.agentId).toBe(agentId);
  }
  expect(f.start({ private: true, chatId: "20", senderId: "20" })).toBe(other);
  expect(session(other)).toBeDefined();
});
it("reserves a disabled exception, releases to All topics and starts fresh on reconnection", async () => {
  const f = await setup(),
    agentId = f.another();
  const original = f.start(),
    other = f.start({ topicId: "50" });
  f.connectAgent(agentId);
  f.exception(agentId, "general", false);
  expect(f.receive()).toBeUndefined();
  expect(f.store.routes.audit(original).active).toBe(false);
  f.exception(agentId);
  const review = f.start();
  f.ready(review);
  f.progress(review, { kind: "stopped", reason: "end_turn" });
  f.exception(agentId, "general", false);
  expect(f.store.routes.audit(review)).toMatchObject({ active: false, retired: null });
  expect(f.receive()).toBeUndefined();
  const { revision } = f.exception(agentId);
  expect(f.start()).toBe(review);
  f.store.bots.disconnect(agentId, f.b.botId, revision);
  const fallback = f.start();
  expect([review, original]).not.toContain(fallback);
  expect(f.store.routes.route(fallback)?.agentId).toBe(f.agent.agentId);
  const fresh = f.connectAgent(agentId).connections.at(-1)!;
  expect(fresh.settings.groups).toEqual([]);
  f.exception(agentId);
  expect(f.start()).not.toBe(review);
  expect(f.start({ topicId: "50" })).toBe(other);
});

it("confines commands, cancellation and pending work to the selected pair", async () => {
  const f = await setup(),
    agentId = f.another();
  f.connectAgent(agentId);
  const b = f.exception(agentId),
    pair = b.connections[1];
  const id = f.start(),
    other = f.start({ topicId: "50" });
  f.ready(id, true);
  f.ready(other);
  const waiting = f.receive({ senderId: "20" })!.requestId!;
  const kept = f.receive({ senderId: "20", topicId: "50" })!.requestId!;
  const restricted = {
    ...pair.settings,
    groups: [
      { ...pair.settings.groups[0], audience: { kind: "selected" as const, users: ["10"] } },
    ],
  };
  f.update(restricted, agentId);
  for (const command of ["status", "queue", "stop", "new"] as const)
    expect(f.store.routes.command(b.botId, f.message({ command, senderId: "20" }))).toBeUndefined();
  expect(f.receive({ mention: true, senderId: "20" })).toBeUndefined();
  expect(f.store.routes.active(id)?.state).toBe("running");
  f.update(restricted, agentId, b.botId, false);
  expect(f.store.routes.active(id)?.state).toBe("cancelling");
  expect(f.store.turns.queue(id)).toEqual([]);
  for (const command of ["status", "queue", "stop", "new"] as const)
    expect(f.store.routes.command(b.botId, f.message({ command }))).toBeUndefined();
  expect(
    f.store.routes.command(b.botId, f.message({ command: "status", topicId: "50" })),
  ).toBeDefined();
  expect(() => f.sessions.resumeQueue(id, waiting)).toThrow();
  expect(f.store.turns.head(other)?.requestId).toBe(kept);
  f.progress(other, { kind: "stopped", reason: "end_turn" });
  expect(f.store.routes.active(other)?.requestId).toBe(kept);
});

it("pauses every linked connection once when its own manager reports a different user", async () => {
  const f = await setup(),
    { bots, routes } = f.store,
    child = f.b.botId;
  const manager = await bots.create("2:manager");
  bots.db.prepare("INSERT INTO telegramManagers VALUES(?,1,NULL)").run(manager.botId);
  bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?,'10',0)").run(child, manager.botId);
  const a = f.another();
  f.connectAgent(a);
  const before = f.exception(a, "8");
  const id = f.start();
  f.ready(id);
  f.start({ text: "queued" });
  const turn = routes.active(id)!;
  bots.db
    .prepare(
      "INSERT INTO telegramDecisions(id,conversationId,turnId,expires,state) VALUES('review',?,?,?,'pending')",
    )
    .run(id, turn.turnId, Date.now() + 10000);
  f.store.outbox.queue(child, f.message(), "pending", "command");
  const report = (user: number) =>
    bots.requests.observe(manager, {
      user: { id: user, is_bot: false },
      bot: { id: 1, is_bot: true, username: "test_bot" },
    });
  report(10);
  bots.reportUser(child, crypto.randomUUID(), "23");
  expect(bots.get(child)).toEqual(before);
  report(23);
  report(23);
  const paused = bots.get(child);
  expect(paused.revision).toBe(before.revision + 1);
  expect(paused.connections).toEqual(before.connections.map((c) => ({ ...c, enabled: false })));
  expect(bots.summary(child).assignments.length).toBeGreaterThan(0);
  expect(routes.allowed(id)).toBe(false);
  expect(f.store.turns.queue(id)).toEqual([]);
  expect(f.store.reviews.get("review")?.state).toBe("cancelled");
  expect(f.store.turns.row(turn.turnId)?.state).toMatch(/cancel/);
  expect(
    bots.db.prepare("SELECT 1 FROM telegramDelivery WHERE state='pending'").get(),
  ).toBeUndefined();
  f.reopen();
  const next = f.store.bots;
  expect(next.managers.entry(child).managedBy).toMatchObject({
    reportedUserId: "23",
    userChanged: true,
  });
  expect(() =>
    next.update(f.agent.agentId, child, { revision: before.revision, enabled: true }),
  ).toThrow(/changed/);
  next.update(f.agent.agentId, child, { revision: paused.revision, enabled: true });
  expect(next.managers.entry(child).managedBy?.userChanged).toBe(false);
  expect(f.store.routes.allowed(id)).toBe(true);
  expect(f.store.history.conversation(id).messages[0].text).toBe("hello");
  expect(f.pair(a).enabled).toBe(false);
});

it("takes the new agent instructions only after Telegram /new", async () => {
  const f = await setup();
  const original = { mode: "append" as const, text: "First" };
  const a = f.store.history.editAgent(f.agent, { instructions: original });
  const id = f.start();
  f.ready(id);
  const replacement = { mode: "replace" as const, text: "Second" };
  f.store.history.editAgent(a, { instructions: replacement });
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  expect(f.store.routes.command(f.b.botId, f.message({ command: "new" }))).toContain(
    "new conversation",
  );
  const next = f.start();
  expect(next).not.toBe(id);
  expect(f.store.history.instructions(id)).toEqual(original);
  expect(f.store.history.instructions(next)).toEqual(replacement);
});

it("rejects Scratch on legacy peers before saving Telegram input and keeps the original snapshot", async () => {
  const f = await setup();
  const a = f.store.history.editAgent(f.agent, { ...f.agent, workspace: "scratch" });
  f.peer.assistants = false;
  expect(f.receive()).toEqual({ unavailable: true, code: "unsupported_daemon" });
  expect(f.store.history.conversations()).toEqual([]);
  expect(f.send).not.toHaveBeenCalled();
  f.peer.assistants = true;
  const id = f.start();
  expect(f.send.mock.calls[0][0].params).toMatchObject({ workspace: "scratch" });
  f.ready(id);
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  f.store.history.editAgent(a, { ...a, workspace: "/new" });
  expect(f.store.history.conversation(id).snapshot.workspace).toBe("scratch");
});
it("rejects instructed Telegram messages on older peers before creating history", async () => {
  const f = await setup();
  f.store.history.editAgent(f.agent, { instructions: { text: "policy", mode: "append" } });
  f.peer.assistants = false;
  expect(f.receive()).toEqual({ unavailable: true, code: "unsupported_daemon" });
  expect(f.store.history.conversations()).toEqual([]);
  f.peer.assistants = true;
  const id = f.start();
  expect(f.send.mock.calls[0][0].params).toMatchObject({
    instructions: { text: "policy" },
    text: "Telegram user 10\nhello",
  });
  f.peer.assistants = false;
  expect(f.receive()).toEqual({ unavailable: true, code: "unsupported_daemon" });
  expect(f.store.turns.queue(id)).toEqual([]);
});

it("keeps a single audit entry per visible part across edits", async () => {
  const f = await setup(),
    id = f.start();
  f.ready(id);
  const { outbox, routes } = f.store;
  const requestId = routes.active(id)!.requestId;
  const drain = () => outbox.drain(f.b, new AbortController().signal);
  let next = 40;
  f.fake.mockImplementation(async (_, init) =>
    Response.json({
      ok: true,
      result: {
        message_id: JSON.parse(init?.body as string).message_id ?? ++next,
      },
    }),
  );
  f.progress(id, { kind: "text", text: "first" });
  await drain();
  f.progress(id, { kind: "text", text: "." });
  f.progress(id, { kind: "tool", tool: { toolCallId: "t" } });
  f.progress(id, { kind: "text", text: "last" });
  await drain();
  expect(routes.audit(id).deliveries).toEqual(
    ["answer", "tools", "answer"].map((kind, i) => ({
      kind,
      requestId,
      state: "sent",
      diagnostic: null,
      messageId: String(41 + i),
    })),
  );
});
it("observes only future attributed sends for an active read-only route", async () => {
  const f = await setup();
  const id = f.start();
  f.ready(id);
  const events: import("../debug-contract").DebugEvent[] = [];
  Object.assign(f.peer, {
    debug: (command: import("@agent-gateway/protocol").DebugControl) => {
      if (command.method === "debug.subscribe")
        f.sessions.debugFrame(f.peer, { ...command, method: "debug.ready" });
      return true;
    },
  });
  const detach = f.sessions.debug.subscribe(
    id,
    (e) => events.push(e),
    () => {},
  );
  expect(events.at(-1)).toMatchObject({ type: "context", sample: "attachment" });
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  f.start({ senderId: "20", sender: "Anna" });
  const starts = events.filter(
    (e) => e.type === "exchange" && e.record.operation === "sessions.start",
  );
  expect(starts).toMatchObject([{ record: { data: { text: "Telegram user 20\nhello" } } }]);
  detach();
});
