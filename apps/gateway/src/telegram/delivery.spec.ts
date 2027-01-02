import { it, expect, onTestFinished, vi } from "vite-plus/test";
import { Telegram } from "./polling";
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
      expect(states).toEqual(["sent", "sent", "sent"]);
      expect(
        bodies
          .slice(0, -1)
          .map((b) => b.text)
          .join(""),
      ).toBe(mode === "ok" ? text : "😉 text");
      expect(bodies.at(-1)?.text).toBe("Tool status unknown");
    } else if (mode === "interrupted") {
      expect(bodies.map((b) => b.text)).toEqual(["Tool status unknown"]);
      expect(states).toEqual(["unknown", "suppressed", "sent"]);
    } else if (mode === "revoked") expect(send).not.toHaveBeenCalled();
    else {
      expect(send).toHaveBeenCalledTimes(mode === "limit" ? 1 : 2);
      if (mode !== "limit") expect(bodies[1].text).toBe("Tool status unknown");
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

type Fixture = Awaited<ReturnType<typeof setup>>;
function queued(f: Fixture) {
  return f.store.bots.db
    .prepare("SELECT body FROM telegramDelivery ORDER BY position")
    .all()
    .map(
      (row) =>
        JSON.parse(String(row.body)) as { text: string; reply_parameters: { message_id: number } },
    );
}

it("only publishes accepted Telegram progress in the checkpoint transaction", async () => {
  const f = await setup(),
    id = f.start();
  f.ready(id);
  const row = f.store.routes.active(id)!;
  const owner = f.store.turns.identity(row);
  const step = {
    owner,
    sequence: row.sequence + 1,
    event: { kind: "text" as const, text: "working" },
  };
  const {
    turns,
    bots: { db },
  } = f.store;
  expect(turns.apply({ ...step, sequence: step.sequence + 1 })?.gap).toBe(true);
  expect(
    turns.apply({ ...step, owner: { ...owner, generation: owner.generation + 1 } }),
  ).toBeUndefined();
  db.exec(
    "CREATE TRIGGER reject_progress AFTER UPDATE ON turns BEGIN SELECT RAISE(ABORT,'rollback'); END",
  );
  expect(() => turns.apply(step)).toThrow("rollback");
  expect(queued(f)).toEqual([]);
  db.exec("DROP TRIGGER reject_progress");
  expect(turns.apply(step)?.accepted).toBe(true);
  expect(turns.apply(step)?.accepted).toBe(false);
  expect(queued(f).map((p) => p.text)).toEqual(["working"]);
  expect(f.store.routes.active(id)?.finishedAt).toBeNull();
});

it("keeps identified replies separate and splits anonymous text at new calls", async () => {
  const f = await setup(),
    id = f.start();
  f.ready(id);
  const write = (text: string, messageId?: string) =>
    f.progress(id, { kind: "text", text, messageId });
  write("  ", "a");
  expect(queued(f)).toEqual([]);
  write("one", "a");
  write("two", "b");
  write("!", "a");
  write("left");
  write(" ");
  write("side");
  f.progress(id, { kind: "tool", tool: { toolCallId: "tool" } });
  write("right");
  f.progress(id, { kind: "tool", tool: { toolCallId: "tool", status: "completed" } });
  write(" side");
  expect(queued(f).map((p) => p.text)).toEqual([
    "  one!",
    "two",
    "left side",
    "Tool completed",
    "right side",
  ]);
});

it("starts a new segment on steering and binds a promoted turn to its own request", async () => {
  const f = await setup(),
    id = f.start();
  f.ready(id, true);
  f.progress(id, { kind: "text", text: "first", messageId: "same" });
  f.start({ senderId: "20", text: "queued" });
  const inputId = f.receive({ mention: true, text: "adjust" })!.requestId!;
  f.progress(id, { kind: "steered", inputId, outcome: "injected" });
  f.progress(id, { kind: "text", text: "second\u00b7part", messageId: "same" });
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  f.ready(id);
  f.progress(id, { kind: "text", text: "third", messageId: "same" });
  expect(queued(f).map((p) => [p.text, p.reply_parameters.message_id])).toEqual([
    ["first", 1],
    ["second\u00b7part", 1],
    ["third", 2],
  ]);
});

it.each([
  { private: true, chatId: "10", topicId: "root" },
  { topicId: "general" },
  { topicId: "57" },
])("renders only action and status for %o", async (location) => {
  const f = await setup(),
    id = f.start(location);
  f.ready(id);
  const call = { title: "private title", command: "private command", paths: ["/private/path"] };
  for (const toolCallId of ["private-a", "private-b"])
    f.progress(id, {
      kind: "tool",
      tool: { ...call, toolCallId, kind: "execute", status: "in_progress" },
    });
  f.progress(id, { kind: "tool", tool: { toolCallId: "private-b", status: "failed" } });
  expect(queued(f).map((p) => p.text)).toEqual(["Execute in progress\nExecute failed"]);
  f.progress(id, { kind: "text", text: "more" });
  f.progress(id, { kind: "tool", tool: { toolCallId: "private-c", ...call } });
  expect(queued(f)[2].text).toBe("Tool status unknown");
  f.progress(id, { kind: "tool", tool: { toolCallId: "private-c", kind: "read" } });
  f.progress(id, { kind: "tool", tool: { toolCallId: "private-a", status: "completed" } });
  expect(queued(f).map((p) => p.text)).toEqual([
    "Execute completed\nExecute failed",
    "more",
    "Read state unknown",
  ]);
  expect(JSON.stringify(queued(f))).not.toContain("private");
});

type Payload = {
  chat_id: string;
  message_id?: number;
  message_thread_id?: number;
  text: string;
  reply_parameters?: { message_id: number };
};
function transport(f: Fixture) {
  const calls: { method: string; body: Payload }[] = [];
  const messages = new Map<number, string>();
  const respond: typeof fetch = async (url, init) => {
    const method = (url as string).split("/").at(-1)!;
    const body = JSON.parse(init?.body as string) as Payload;
    calls.push({ method, body });
    const message_id = body.message_id ?? messages.size + 1;
    messages.set(message_id, body.text);
    return Response.json({ ok: true, result: { message_id } });
  };
  const send = vi.fn(respond);
  const api = new TelegramApi(send);
  f.store.bots.api = api;
  const drain = () => f.store.outbox.drain(f.b, new AbortController().signal);
  return { drain, calls, messages, api, send, respond };
}

it("sends a note, one updating series and an independent final answer in the original topic", async () => {
  const f = await setup(),
    id = f.start({ topicId: "777" });
  f.ready(id);
  const { drain, calls, messages } = transport(f);
  let now = Date.now();
  vi.spyOn(f.store.bots, "now").mockImplementation(() => now);
  const step = async (event: Parameters<Fixture["progress"]>[1]) => {
    now += 1000;
    f.progress(id, event);
    await drain();
  };
  await step({ kind: "text", text: "Checking", messageId: "first" });
  expect([...messages.values()]).toEqual(["Checking"]);
  await step({ kind: "text", text: " tests.", messageId: "first" });
  await step({ kind: "tool", tool: { toolCallId: "a", kind: "execute", status: "in_progress" } });
  expect(messages.get(2)).toBe("Execute in progress");
  await step({ kind: "tool", tool: { toolCallId: "b", kind: "read", status: "pending" } });
  await step({ kind: "tool", tool: { toolCallId: "a", status: "completed" } });
  await step({ kind: "tool", tool: { toolCallId: "b", status: "completed" } });
  await step({ kind: "text", text: "No tests found.", messageId: "last" });
  await step({ kind: "stopped", reason: "end_turn" });
  expect([...messages.values()]).toEqual([
    "Checking tests.",
    "Execute completed\nRead completed",
    "No tests found.",
  ]);
  expect(calls.map((c) => c.method)).toEqual([
    "sendMessage",
    "editMessageText",
    "sendMessage",
    "editMessageText",
    "editMessageText",
    "editMessageText",
    "sendMessage",
  ]);
  for (const { body, method } of calls) {
    expect(body).toMatchObject({ chat_id: "-5", link_preview_options: { is_disabled: true } });
    if (method === "sendMessage")
      expect(body).toMatchObject({ message_thread_id: 777, reply_parameters: { message_id: 1 } });
    else {
      expect(body.message_thread_id).toBeUndefined();
      expect(body.reply_parameters).toBeUndefined();
      expect(body.message_id).toBe(body.text.startsWith("Execute") ? 2 : 1);
    }
  }
});

it("coalesces revisions in flight and lets reviews and other chats pass a paced edit", async () => {
  const f = await setup(),
    id = f.start();
  f.ready(id);
  let now = Date.now();
  vi.spyOn(f.store.bots, "now").mockImplementation(() => now);
  const { drain, calls, messages, send, respond } = transport(f);
  const chunk = (text: string) => f.progress(id, { kind: "text", text });
  chunk("A");
  send
    .mockImplementationOnce((...args) => {
      chunk("B");
      chunk("C");
      return respond(...args);
    })
    .mockImplementationOnce((...args) => {
      chunk("D");
      return respond(...args);
    });
  await drain();
  expect(calls.map((c) => c.body.text)).toEqual(["A", "ABC"]);
  chunk("E");
  const other = f.start({ private: true, chatId: "10", topicId: "root" });
  f.ready(other);
  f.progress(other, { kind: "text", text: "different chat" });
  f.progress(id, {
    kind: "permission",
    permission: {
      permissionId: crypto.randomUUID(),
      expiresAt: now + 60000,
      tool: { toolCallId: "a", title: "review" },
      options: [{ optionId: "no", kind: "reject_once", name: "No" }],
    },
  });
  await drain();
  expect(calls[2].body.text).toBe("different chat");
  expect(calls[3].body.text).toContain("decision");
  now += 999;
  await drain();
  expect(messages.get(1)).toBe("ABC");
  now++;
  await drain();
  expect(messages.get(1)).toBe("ABCDE");
  expect(calls).toHaveLength(5);
  f.progress(other, { kind: "tool", tool: { toolCallId: "a", kind: "edit" } });
  await drain();
  f.progress(other, { kind: "tool", tool: { toolCallId: "a", title: "not shown" } });
  await drain();
  expect(calls).toHaveLength(6);
});

it("holds separators across a restart without sending blank edits at a page boundary", async () => {
  const f = await setup(),
    id = f.start();
  f.ready(id);
  const { drain, calls, messages, api } = transport(f);
  const write = (text: string) => f.progress(id, { kind: "text", text });
  const head = "a".repeat(4095);
  write(head);
  await drain();
  write(" ");
  await drain();
  expect(calls).toHaveLength(1);
  f.reopen();
  f.store.bots.api = api;
  write("next");
  await drain();
  write("\n");
  await drain();
  expect(calls.map((c) => c.method)).toEqual(["sendMessage", "sendMessage"]);
  write("line");
  await drain();
  expect([...messages.values()]).toEqual([head, " next\nline"]);
});

it("grows text across a surrogate boundary and keeps late updates on their original tool page", async () => {
  const f = await setup(),
    id = f.start();
  f.ready(id);
  const { drain, messages } = transport(f);
  const head = "a".repeat(4095);
  f.progress(id, { kind: "text", text: head });
  await drain();
  const end = "😉" + "b".repeat(4094) + "tail";
  f.progress(id, { kind: "text", text: end });
  await drain();
  expect([...messages.values()]).toEqual([head, end.slice(0, -4), "tail"]);
  for (let i = 0; i < 200; i++)
    f.progress(id, {
      kind: "tool",
      tool: { toolCallId: String(i), kind: "switch_mode", status: "in_progress" },
    });
  await drain();
  expect(messages.size).toBe(5);
  const firstPage = messages.get(4)!,
    lastPage = messages.get(5)!;
  for (const page of [firstPage, lastPage]) {
    expect(page.length).toBeLessThanOrEqual(4096);
    expect(page.split("\n").every((s) => s === "Switch mode in progress")).toBe(true);
  }
  expect(firstPage.split("\n")).toHaveLength(157);
  expect(lastPage.split("\n")).toHaveLength(43);
  f.progress(id, { kind: "tool", tool: { toolCallId: "0", status: "failed" } });
  await drain();
  expect(messages.get(4)).toBe(firstPage.replace("in progress", "failed"));
  expect(messages.get(5)).toBe(lastPage);
  vi.spyOn(f.store.bots, "now").mockReturnValue(Date.now() + 1000);
  f.progress(id, { kind: "tool", tool: { toolCallId: "157", status: "completed" } });
  await drain();
  expect(messages.get(5)).toBe(lastPage.replace("in progress", "completed"));
  expect(messages.get(4)).toBe(firstPage.replace("in progress", "failed"));
});

it("fits the longest missing-status lines in their existing message part", async () => {
  const f = await setup(),
    id = f.start();
  f.ready(id);
  for (let i = 0; i < 158; i++)
    f.progress(id, { kind: "tool", tool: { toolCallId: String(i), kind: "switch_mode" } });
  const line = "Switch mode state unknown";
  const pages = queued(f).map((p) => p.text);
  expect(pages).toEqual([Array(157).fill(line).join("\n"), line]);
  expect(pages[0].length).toBeLessThanOrEqual(4096);
});

it.each([
  "end_turn",
  "max_tokens",
  "max_turn_requests",
  "refusal",
  "cancelled",
  "failed",
  "timeout",
  "unknown",
] as const)("keeps partial text and sends at most one terminal notice on %s", async (outcome) => {
  const f = await setup(),
    id = f.start();
  const turn = f.store.routes.active(id)!;
  f.ready(id);
  const { drain, messages } = transport(f);
  f.progress(id, { kind: "text", text: "partial" });
  await drain();
  f.progress(id, { kind: "text", text: " answer" });
  if (outcome === "timeout") {
    f.store.bots.db.exec("UPDATE turns SET deadline=1");
    f.store.turns.expire();
  } else if (outcome === "failed") f.progress(id, { kind: "failed", code: "agent_error" });
  else if (outcome === "unknown") f.progress(id, { kind: "unknown" });
  else f.progress(id, { kind: "stopped", reason: outcome });
  await drain();
  f.store.outbox.capture(id, turn.turnId);
  await drain();
  expect(messages.get(1)).toBe("partial answer");
  expect(messages.size).toBe(outcome === "end_turn" ? 1 : 2);
  if (outcome !== "end_turn")
    expect(messages.get(2)).toContain(
      outcome === "cancelled"
        ? "Stopped"
        : outcome === "failed"
          ? "failed"
          : outcome === "unknown" || outcome === "timeout"
            ? "unknown"
            : "stopped before",
    );
});
it.each([true, false])("retains the empty result notice when tools ran: %s", async (tools) => {
  const f = await setup(),
    id = f.start();
  f.ready(id);
  if (tools) f.progress(id, { kind: "tool", tool: { toolCallId: "a" } });
  f.progress(id, { kind: "text", text: " \n" });
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  expect(queued(f).map((p) => p.text)).toEqual([
    ...(tools ? ["Tool status unknown"] : []),
    "The agent finished without a text reply.",
  ]);
});

it.each(["disable", "revoke", "move", "retire"] as const)(
  "fences pending and in-flight edits on %s",
  async (mode) => {
    const f = await setup(),
      id = f.start();
    f.ready(id);
    const { drain, send, respond, calls } = transport(f);
    const write = (text: string) => f.progress(id, { kind: "text", text });
    write("one");
    await drain();
    write(" two");
    send.mockImplementationOnce(async (...args) => {
      write(" three");
      f.progress(id, { kind: "tool", tool: { toolCallId: "a" } });
      if (mode === "disable") {
        f.update(f.settings, undefined, undefined, false);
        f.update(f.settings, undefined, undefined, true);
      } else if (mode === "revoke") {
        f.update({
          ...f.settings,
          groups: [{ ...f.settings.groups[0], audience: { kind: "selected", users: [] } }],
        });
        f.update(f.settings);
      } else if (mode === "move") {
        const next = f.another();
        f.connectAgent(next);
        f.exception(next);
      } else f.store.history.transaction(() => f.store.routes.retire(id, "test"));
      return respond(...args);
    });
    await drain();
    const outbox = f.store.outbox;
    outbox.recover(f.b.botId);
    await outbox.drain(f.store.bots.get(f.b.botId), new AbortController().signal);
    expect(calls.map((c) => c.method)).toEqual(["sendMessage", "editMessageText"]);
    expect(f.store.routes.audit(id).deliveries.map((d) => d.state)).toEqual([
      "unknown",
      "suppressed",
    ]);
  },
);

it.each(["send", "edit"] as const)(
  "keeps the newest content and retry delay on a rate-limited %s",
  async (phase) => {
    const f = await setup(),
      id = f.start();
    f.ready(id);
    const { drain, send, messages } = transport(f);
    let now = Date.now();
    vi.spyOn(f.store.bots, "now").mockImplementation(() => now);
    const write = (text: string) => f.progress(id, { kind: "text", text });
    write("first");
    if (phase === "edit") {
      await drain();
      write(" second");
    }
    send.mockResolvedValueOnce(
      Response.json({ ok: false, error_code: 429, parameters: { retry_after: 8 } }),
    );
    await drain();
    write(" last");
    now += 7999;
    await drain();
    const n = phase === "edit" ? 2 : 1;
    expect(send).toHaveBeenCalledTimes(n);
    now++;
    await drain();
    expect(send).toHaveBeenCalledTimes(n + 1);
    expect([...messages.values()]).toEqual([phase === "edit" ? "first second last" : "first last"]);
  },
);

it.each(["forbidden", "lost", "restart", "acknowledged"] as const)(
  "isolates a tool edit on %s and keeps the final answer",
  async (mode) => {
    const f = await setup(),
      id = f.start();
    f.ready(id);
    const { drain, send, api, messages } = transport(f);
    f.progress(id, { kind: "tool", tool: { toolCallId: "a", kind: "read", status: "pending" } });
    await drain();
    f.progress(id, { kind: "tool", tool: { toolCallId: "a", status: "completed" } });
    if (mode === "forbidden")
      send.mockResolvedValueOnce(Response.json({ ok: false, error_code: 403 }));
    if (mode === "lost") send.mockRejectedValueOnce(Error("private failure"));
    if (mode === "restart") f.store.bots.db.exec("UPDATE telegramDelivery SET state='sending'");
    else await drain();
    f.reopen();
    f.store.bots.api = api;
    f.store.outbox.recover(f.b.botId);
    f.progress(id, { kind: "tool", tool: { toolCallId: "a", status: "failed" } });
    f.progress(id, { kind: "text", text: "answer" });
    f.progress(id, { kind: "stopped", reason: "end_turn" });
    await drain();
    await drain();
    expect(f.store.routes.audit(id).deliveries).toMatchObject([
      {
        kind: "tools",
        messageId: "1",
        state: mode === "acknowledged" ? "sent" : mode === "forbidden" ? "failed" : "unknown",
      },
      { kind: "answer", messageId: "2", state: "sent" },
    ]);
    expect(messages.get(2)).toBe("answer");
    expect(
      send.mock.calls.filter(([url]) => (url as string).endsWith("editMessageText")),
    ).toHaveLength(mode === "restart" ? 0 : mode === "acknowledged" ? 2 : 1);
    expect(f.send.mock.calls.filter(([c]) => c.method === "sessions.start")).toHaveLength(1);
  },
);

it("resumes a quiet tool after gateway restart with one series between two live replies", async () => {
  const f = await setup();
  const { drain, calls, messages, api, send, respond } = transport(f);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  vi.spyOn(f.store.bots, "now").mockImplementation(() => Date.now());
  const actions = vi.fn();
  const ok = (result: unknown) => Response.json({ ok: true, result });
  send.mockImplementation(async (url, init) => {
    switch ((url as string).split("/").at(-1)) {
      case "getMe":
        return ok({ id: 1, is_bot: true, username: "test_bot" });
      case "getWebhookInfo":
        return ok({ url: "" });
      case "getUpdates":
        return new Promise((_, reject) =>
          init!.signal!.addEventListener("abort", () => reject(Error("closed"))),
        );
      case "sendChatAction":
        actions();
        return ok(true);
      case "setMessageReaction":
        return ok(true);
      default:
        return respond(url, init);
    }
  });
  let reader = new Telegram(f.store, f.sessions);
  onTestFinished(() => reader.close());
  await vi.advanceTimersByTimeAsync(0);
  const id = f.start({ topicId: "777" });
  f.ready(id);
  f.progress(id, { kind: "text", text: "Checking tests." });
  await drain();
  expect([...messages.values()]).toEqual(["Checking tests."]);
  f.progress(id, {
    kind: "tool",
    tool: { toolCallId: "a", title: "pnpm test", kind: "execute", status: "in_progress" },
  });
  await drain();
  expect(messages.get(2)).toBe("Execute in progress");
  const count = actions.mock.calls.length;
  expect(count).toBeGreaterThan(0);
  await vi.advanceTimersByTimeAsync(4000);
  expect(actions).toHaveBeenCalledTimes(count + 1);

  reader.close();
  f.reopen();
  f.store.bots.api = api;
  reader = new Telegram(f.store, f.sessions);
  await vi.advanceTimersByTimeAsync(4000);
  expect(f.store.routes.active(id)?.recoverBy).toBeTruthy();
  expect(actions).toHaveBeenCalledTimes(count + 1);
  const [command] = f.send.mock.calls.at(-1)!;
  if (command.method !== "sessions.reconcile") throw Error("Expected reconciliation");
  f.sessions.receive(f.peer, {
    jsonrpc: "2.0",
    id: command.id,
    result: { owner: command.params.owner, status: "known" },
  });
  expect(actions).toHaveBeenCalledTimes(count + 2);
  f.progress(id, { kind: "tool", tool: { toolCallId: "a", status: "completed" } });
  f.progress(id, {
    kind: "tool",
    tool: { toolCallId: "b", title: "List files", kind: "read", status: "in_progress" },
  });
  await drain();
  expect(messages.get(2)).toBe("Execute completed\nRead in progress");
  f.progress(id, { kind: "tool", tool: { toolCallId: "b", status: "completed" } });
  f.progress(id, { kind: "text", text: "No tests found." });
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  await vi.advanceTimersByTimeAsync(5000);
  await drain();
  expect(actions).toHaveBeenCalledTimes(count + 2);
  expect([...messages.values()]).toEqual([
    "Checking tests.",
    "Execute completed\nRead completed",
    "No tests found.",
  ]);
  expect(calls.map((c) => c.body.message_id ?? "new")).toEqual(["new", "new", 2, 2, "new"]);
  expect(f.store.routes.audit(id).deliveries).toMatchObject([
    { messageId: "1", state: "sent" },
    { messageId: "2", state: "sent" },
    { messageId: "3", state: "sent" },
  ]);
  expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.start")).toHaveLength(1);
});

it.each(["during", "after"])(
  "skips a redundant tool edit when content reverts %s a rate limit",
  async (when) => {
    const f = await setup(),
      id = f.start();
    f.ready(id);
    const { drain, send, messages } = transport(f);
    let now = Date.now();
    vi.spyOn(f.store.bots, "now").mockImplementation(() => now);
    const update = (status: "pending" | "in_progress" | "completed") =>
      f.progress(id, { kind: "tool", tool: { toolCallId: "a", kind: "read", status } });
    update("pending");
    await drain();
    update("in_progress");
    send.mockImplementationOnce(async () => {
      if (when === "during") update("pending");
      return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 8 } });
    });
    await drain();
    if (when === "after") update("pending");
    expect(f.store.routes.audit(id).deliveries).toMatchObject([
      { state: "sent", messageId: "1", diagnostic: null },
    ]);
    now += 2000;
    update("completed");
    await drain();
    expect(send).toHaveBeenCalledTimes(2);
    now += 6000;
    await drain();
    expect(send).toHaveBeenCalledTimes(3);
    expect([...messages.values()]).toEqual(["Read completed"]);
  },
);

it("delivers only the ordinary Telegram response while Debug is open", async () => {
  const f = await setup();
  const id = f.start();
  Object.assign(f.peer, {
    debug: (command: import("@agent-gateway/protocol").DebugControl) => {
      if (command.method === "debug.subscribe")
        f.sessions.debugFrame(f.peer, { ...command, method: "debug.ready" });
      return true;
    },
  });
  const listener = vi.fn();
  const close = f.sessions.debug.subscribe(id, listener, () => {});
  f.ready(id);
  f.progress(id, { kind: "text", text: "ordinary" });
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  const sent: string[] = [];
  f.store.bots.api = new TelegramApi(async (_, init) => {
    sent.push(init?.body as string);
    return Response.json({ ok: true, result: { message_id: 1 } });
  });
  await f.store.outbox.drain(f.b, new AbortController().signal);
  expect(JSON.stringify(listener.mock.calls)).toContain("sessions.prompt");
  expect(sent.map((body) => JSON.parse(body).text)).toEqual(["ordinary"]);
  expect(sent.join("")).not.toMatch(/sessions\.|debug|exchange|sequence/);
  close();
});
