import { it, expect, vi } from "vite-plus/test";
import { setup } from "./fixture";
import { TelegramApi } from "./api";

it.each(["ok", "lost", "forbidden", "limit", "revoked", "restart", "interrupted"])(
  "preserves destination and ordered Unicode parts on %s",
  async (mode) => {
    const f = await setup(),
      id = f.start({ topicId: "777" });
    f.ready(id);
    const text = "a".repeat(4095) + "😉 text";
    f.progress(id, { kind: "text", text });
    f.progress(id, { kind: "tool", tool: { toolCallId: "x", title: "private" } });
    f.progress(id, { kind: "stopped", reason: "end_turn" });

    const bodies: Record<string, unknown>[] = [];
    const send = vi.fn<typeof fetch>(async (_, init) => {
      bodies.push(JSON.parse(init?.body as string));
      if (mode === "lost") throw Error("private");
      if (mode === "limit" || mode === "forbidden")
        return Response.json({
          ok: false,
          error_code: mode === "limit" ? 429 : 403,
          parameters: { retry_after: 10 },
        });
      return Response.json({ ok: true, result: { message_id: bodies.length } });
    });
    if (mode === "revoked") f.update({ ...f.settings, groups: [] });
    f.store.bots.api = new TelegramApi(send);
    const drain = () =>
      f.store.outbox.drain(f.store.bots.get(f.b.botId), new AbortController().signal);
    if (mode === "interrupted") {
      f.store.bots.db.exec("UPDATE telegramDelivery SET state='sending' WHERE position=1");
      f.reopen();
      f.store.bots.api = new TelegramApi(send);
      f.store.outbox.recover(f.b.botId);
    }
    if (mode === "restart") {
      f.store.bots.db.exec("UPDATE telegramDelivery SET state='sent' WHERE position=1");
      f.reopen();
      f.store.bots.api = new TelegramApi(send);
    }
    await drain();
    await drain();
    const states = f.store.routes.audit(id).deliveries.map((d) => d.state);
    if (mode === "ok" || mode === "restart") {
      expect(states).toEqual(["sent", "sent"]);
      expect(bodies.map((b) => b.text).join("")).toBe(mode === "ok" ? text : "😉 text");
    } else if (mode === "interrupted") {
      expect(send).not.toHaveBeenCalled();
      expect(states).toEqual(["unknown", "suppressed"]);
    } else if (mode === "revoked") expect(send).not.toHaveBeenCalled();
    else {
      expect(send).toHaveBeenCalledOnce();
      expect(states[0]).toBe(mode === "lost" ? "unknown" : mode === "limit" ? "pending" : "failed");
    }
    for (const body of bodies)
      expect(body).toMatchObject({
        chat_id: "-5",
        message_thread_id: 777,
        reply_parameters: { message_id: 1 },
        link_preview_options: { is_disabled: true },
      });
    expect(JSON.stringify(bodies)).not.toContain("private");
    expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.start")).toHaveLength(1);
  },
);
it("does not resend an outstanding send after a process restart", async () => {
  const f = await setup(),
    id = f.start();
  f.progress(id, { kind: "failed", code: "timeout" });
  f.store.bots.db.exec("UPDATE telegramDelivery SET state='sending'");
  f.reopen();
  f.store.outbox.recover(f.b.botId);
  expect(f.store.routes.audit(id).deliveries[0].state).toBe("unknown");
});
it.each(["injected", "promptRequired", "unknown"] as const)(
  "reflects only committed input dispositions on %s",
  async (outcome) => {
    const f = await setup(),
      id = f.start();
    f.ready(id, true);
    f.start({ senderId: "20" });
    const inputId = f.receive({ mention: true })!.requestId!;
    const calls: string[] = [];
    f.store.bots.api = new TelegramApi(async (_, init) => {
      const body = JSON.parse(init?.body as string);
      calls.push(body.message_id + " " + body.reaction[0].emoji);
      if (body.message_id === 2 && body.reaction[0].emoji === "✍️") {
        f.progress(id, { kind: "steered", inputId, outcome });
        f.progress(id, { kind: "stopped", reason: "end_turn" });
        return Response.json({ ok: false, error_code: 403 });
      }
      return Response.json({ ok: true, result: true });
    });
    const react = () => f.store.outbox.react(f.b, new AbortController().signal);
    await react();
    await react();
    await react();
    await react();
    expect(calls.slice(0, 2)).toEqual(["1 👀", "2 ✍️"]);
    if (outcome === "unknown") expect(calls).toHaveLength(2);
    else expect(calls.slice(2)).toEqual(["2 👀", outcome === "injected" ? "3 ⚡" : "3 ✍️"]);
    expect(f.store.bots.get(f.b.botId).diagnostic).toContain("Reactions");
  },
);
it("suppresses unsent status notices across disable and re-enable", async () => {
  const f = await setup();
  const { bots, outbox } = f.store;
  const owner = f.another();
  f.connectAgent(owner);
  const { revision } = f.exception(owner);
  outbox.queue(f.b.botId, f.message(), "Idle", "command");
  const disabled = bots.update(owner, f.b.botId, { revision, enabled: false });
  expect(disabled.connections[0].enabled).toBe(true);
  const enabled = bots.update(owner, f.b.botId, { revision: disabled.revision, enabled: true });
  const send = vi.fn<typeof fetch>();
  bots.api = new TelegramApi(send);
  await outbox.drain(enabled, new AbortController().signal);
  expect(send).not.toHaveBeenCalled();
});

it("suppresses unsent commands, notices, reactions and replies across reassignment", async () => {
  const f = await setup(),
    { bots, outbox } = f.store,
    { botId } = f.b;
  outbox.queue(botId, f.message(), "Idle", "command");
  outbox.queue(botId, f.message(), "Unavailable", "notice");
  const id = f.start();
  f.ready(id);
  f.progress(id, { kind: "text", text: "private" });
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  const agentId = f.another();
  f.connectAgent(agentId);
  const { revision } = f.exception(agentId);
  const back = bots.disconnect(agentId, botId, revision);
  f.reopen();
  const send = vi.fn<typeof fetch>();
  f.store.bots.api = new TelegramApi(send);
  const signal = new AbortController().signal;
  await f.store.outbox.react(back, signal);
  await f.store.outbox.drain(back, signal);
  expect(send).not.toHaveBeenCalled();
  expect(
    f.store.bots.db.prepare("SELECT kind,state FROM telegramDelivery ORDER BY position").all(),
  ).toEqual(["command", "notice", "answer"].map((kind) => ({ kind, state: "suppressed" })));
});
it("keeps a revoked sender's pending output suppressed after access returns", async () => {
  const f = await setup(),
    { outbox, bots } = f.store;
  outbox.queue(f.b.botId, f.message({ senderId: "20" }), "Waiting", "command");
  f.update({
    ...f.settings,
    groups: [{ ...f.settings.groups[0], audience: { kind: "selected", users: ["10"] } }],
  });
  const b = f.update(f.settings);
  const send = vi.fn<typeof fetch>();
  bots.api = new TelegramApi(send);
  await outbox.drain(b, new AbortController().signal);
  expect(send).not.toHaveBeenCalled();
});

it.each(["sendMessage", "setMessageReaction"])(
  "records %s rejection before signaling a credential change",
  async (method) => {
    const f = await setup();
    const chat = f.start();
    f.ready(chat);
    f.progress(chat, { kind: "stopped", reason: "end_turn" });
    const { outbox, routes } = f.store;
    const controller = new AbortController();
    const reject = vi.fn(() => controller.abort());
    outbox.rejected = reject;
    f.fake.mockClear();
    f.fake.mockImplementation(async (url) =>
      Response.json({ ok: false, error_code: 401, description: url }),
    );
    const attempt = (signal: AbortSignal) =>
      method === "sendMessage" ? outbox.drain(f.b, signal) : outbox.react(f.b, signal);
    await attempt(controller.signal);
    await attempt(new AbortController().signal);
    expect(reject).toHaveBeenCalledOnce();
    expect(f.fake).toHaveBeenCalledOnce();
    if (method === "sendMessage")
      expect(routes.audit(chat).deliveries).toMatchObject([
        { state: "failed", diagnostic: expect.stringContaining("rejected") },
      ]);
    expect(JSON.stringify(routes.audit(chat))).not.toContain("1:token");
    expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.start")).toHaveLength(1);
  },
);
