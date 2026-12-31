import { expect, it } from "vite-plus/test";
import { setup } from "./fixture";
it("keys active history by bot, actual topic and chat, retaining author identity after restart", async () => {
  const f = await setup();
  const other = await f.store.bots.create("2:example", f.agent.agentId);
  await f.store.bots.edit(other.botId, { revision: 1, settings: f.settings, enabled: true });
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
  const settings = { ...f.settings, groups: [{ ...f.settings.groups[0], agentId: agent.agentId }] };
  await f.store.bots.edit(f.b.botId, { revision: 2, settings });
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
  await f.store.bots.edit(f.b.botId, { revision: 2, settings });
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
    if (mode === "disable") await bots.edit(bid, { revision: 2, enabled: false });
    if (mode === "remove") bots.remove(bid);
    if (mode === "move") f.store.history.editAgent(f.agent, { ...f.agent, workspace: "/other" });
    if (mode === "delete") f.store.history.deleteAgent(f.agent.agentId);
    if (mode === "retarget") {
      const agentId = f.store.history.createAgent({ ...f.agent, name: "Other" }).agentId;
      await bots.edit(bid, {
        revision: 2,
        settings: {
          ...f.settings,
          groups: [{ ...f.settings.groups[0], topics: [{ topicId: "general", agentId }] }],
        },
      });
      expect(f.start()).not.toBe(id);
      expect(f.start({ topicId: "50" })).toBe(other);
    }
    if (mode === "rotate") {
      await bots.edit(bid, { revision: 2, token: "1:rotated" });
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
  f.start({ text: "secret body" });
  expect(command("new")).toContain("Cannot");
  expect(command("stop", "8")).toContain("Idle");
  expect(command("stop")).toContain("pending");
  expect(command("queue")).toContain("paused");
  expect(command("queue")).not.toContain("secret body");
  f.progress(id, { kind: "stopped", reason: "cancelled" });
  expect(command("new")).toContain("Cannot");
  f.store.turns.removeQueued(id, f.store.turns.head(id)!.requestId);
  expect(command("new")).toContain("next");
  const next = f.start();
  expect(next).not.toBe(id);
  expect(() => f.store.turns.cancel(id, row.turnId)).toThrow();
  expect(f.store.routes.active(next)).toBeDefined();
  expect(f.store.history.conversation(id).messages).toHaveLength(1);
});
import type { Incoming } from "./normalize";
