import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../store";
import { Coordinator } from "../coordinator";
import { readDirectory } from "./directory";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { Telegram } from "./polling";
import { setup } from "./fixture";
import { TelegramApi, TelegramFailure } from "./api";
import { HistoryError } from "../history";
import type { Bot } from "./policy";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function update(update_id: number, extra: object = {}) {
  return {
    update_id,
    message: {
      message_id: update_id,
      chat: { type: "supergroup", id: -5, is_forum: true },
      from: { is_bot: false, id: 10, first_name: "Anna" },
      date: Math.ceil(Date.now() / 1000) + 5,
      text: "hello",
      ...extra,
    },
  };
}
async function harness() {
  const f = await setup();
  const calls: { method: string; body: Record<string, unknown>; account: number }[] = [];
  const batches = new Map<number, unknown[][]>();
  let conflict = false;
  const managers = new Set([1, 2]);
  const api = new TelegramApi(async (url, init) => {
    const path = url as string,
      account = path.includes("bot2:") ? 2 : 1,
      method = path.split("/").at(-1)!;
    const body = JSON.parse(init?.body as string);
    calls.push({ account, method, body });
    if (method === "setMySettings") {
      if (body.can_manage_bots) managers.add(account);
      else managers.delete(account);
      return Response.json({ ok: true, result: true });
    }
    if (method === "getUpdates" && conflict) return Response.json({ ok: false, error_code: 409 });
    const result =
      method === "getMe"
        ? {
            is_bot: true,
            id: account,
            username: "test_bot",
            can_manage_bots: managers.has(account),
          }
        : method === "getWebhookInfo"
          ? { url: "" }
          : method === "getUpdates"
            ? (batches.get(account)?.shift() ?? [])
            : { message_id: calls.length };
    return Response.json({ ok: true, result });
  });
  f.store.bots.api = api;
  const service = new Telegram(f.store, f.sessions);
  onTestFinished(() => service.close());
  const consume = (raw: unknown, b: Bot = f.b) =>
    service.consume(b, raw, new AbortController().signal);
  return {
    f,
    service,
    calls,
    batches,
    consume,
    conflict: () => {
      conflict = true;
    },
  };
}
it("shares one reader from first enable to last disconnect and keeps the cursor", async () => {
  const { f, calls, batches } = await harness();
  const { bots } = f.store;
  const { botId } = await bots.create("2:new"),
    a = f.agent.agentId,
    b = f.another();
  f.connectAgent(a, botId);
  f.connectAgent(b, botId);
  const polls = () => calls.filter((c) => c.account === 2 && c.method === "getUpdates");
  await expect.poll(() => bots.get(f.b.botId).status).toBe("polling");
  expect(polls()).toHaveLength(0);
  batches.set(2, [[update(7)]]);
  const first = f.update(f.settings, a, botId, true);
  await expect.poll(() => bots.row(botId).offset).toBe(8);
  const challenge = bots.discovery.start(botId, {
    agentId: b,
    kind: "user",
    revision: first.revision,
  });
  bots.discovery.cancel(b, botId, challenge.id);
  expect(calls.filter((c) => c.account === 2 && c.method === "getWebhookInfo")).toHaveLength(1);
  const both = bots.update(b, botId, { revision: first.revision, enabled: true });
  await expect.poll(() => bots.get(botId).status).toBe("polling");
  const one = bots.update(a, botId, { revision: both.revision, enabled: false });
  await expect.poll(() => bots.get(botId).status).toBe("polling");
  const last = bots.disconnect(b, botId, one.revision);
  expect(last.status).toBe("idle");
  const count = polls().length;
  await delay(150);
  expect(polls()).toHaveLength(count);
  expect(bots.row(botId).offset).toBe(8);
});

it.each(["cancel", "expire"])("ends setup polling on %s without dispatching input", async (end) => {
  const { f, calls, batches } = await harness();
  const { bots } = f.store,
    { botId } = f.b;
  const { revision } = bots.update(f.agent.agentId, botId, {
    revision: f.b.revision,
    enabled: false,
  });
  batches.set(1, [[update(8)]]);
  const d = bots.discovery.start(botId, { agentId: f.agent.agentId, revision, kind: "user" });
  await expect.poll(() => bots.row(botId).offset).toBe(9);
  if (end === "cancel") bots.discovery.cancel(f.agent.agentId, botId, d.id);
  else bots.db.prepare("UPDATE telegramDiscoveries SET expires=0 WHERE id=?").run(d.id);
  const count = calls.length;
  await delay(150);
  expect(calls).toHaveLength(count);
  expect(bots.get(botId).status).toBe("idle");
  expect(f.send).not.toHaveBeenCalled();
});

it("polls independently, skips old messages and stale credentials, and stops on conflict", async () => {
  const { f, service, calls, batches, conflict } = await harness();
  batches.set(1, [[update(1, { date: 1 }), update(2)]]);
  batches.set(2, [[update(2)]]);
  await f.addBot("2:example");
  await expect.poll(() => f.store.history.conversations().length).toBe(2);
  expect(f.store.bots.row(f.b.botId).offset).toBe(3);
  expect(f.store.turns.pending()).toHaveLength(2);
  const disabled = f.store.bots.update(f.agent.agentId, f.b.botId, {
    revision: f.b.revision,
    enabled: false,
  });
  batches.set(1, [[update(3, { date: 1 })]]);
  f.store.bots.update(f.agent.agentId, f.b.botId, { revision: disabled.revision, enabled: true });
  await expect.poll(() => f.store.bots.row(f.b.botId).offset).toBe(4);
  expect(f.store.turns.pending()).toHaveLength(1);
  conflict();
  await expect.poll(() => f.store.bots.get(f.b.botId).status).toBe("error");
  expect(f.store.bots.get(f.b.botId).diagnostic).toContain("conflict");
  service.close();
  const n = calls.length;
  await delay(150);
  expect(calls).toHaveLength(n);
});
it("fences an old poll after rotation and honors rate limits", async () => {
  const f = await setup();
  let resolve!: (r: Response) => void;
  const pending = new Promise<Response>((done) => (resolve = done));
  const calls = vi.fn<typeof fetch>(async (url) => {
    if ((url as string).endsWith("getUpdates"))
      return (url as string).includes("rotated")
        ? Response.json({ ok: false, error_code: 429, parameters: { retry_after: 10 } })
        : pending;
    return Response.json({
      ok: true,
      result: { is_bot: true, id: 1, username: "test_bot", url: "" },
    });
  });
  f.store.bots.api = new TelegramApi(calls);
  const service = new Telegram(f.store, f.sessions);
  onTestFinished(() => service.close());
  await expect.poll(() => calls.mock.calls.length).toBe(3);
  await f.store.bots.edit(f.b.botId, { revision: f.b.revision, token: "1:rotated" });
  resolve(Response.json({ ok: true, result: [update(5)] }));
  await expect.poll(() => f.store.bots.get(f.b.botId).diagnostic).toContain("Rate limited");
  expect(f.store.history.conversations()).toEqual([]);
  expect(f.store.bots.row(f.b.botId).offset).toBeNull();
  expect(calls).toHaveBeenCalledTimes(7);
});
it("normal restart continues at the durable offset", async () => {
  const { f, service, consume } = await harness();
  await consume(update(7));
  service.close();
  const api = f.store.bots.api;
  f.reopen();
  const mock = vi.spyOn(api, "call");
  f.store.bots.api = api;
  const restarted = new Telegram(f.store, f.sessions);
  onTestFinished(() => restarted.close());
  await expect
    .poll(() => mock.mock.calls.find((c) => c[1] === "getUpdates")?.[2])
    .toMatchObject({ offset: 8 });
});
it("commits admission, receipts and position together before any dispatch", async () => {
  const { f, consume, service } = await harness();
  const db = f.store.bots.db;
  db.exec(
    "CREATE TRIGGER crash BEFORE UPDATE OF offset ON telegramBots BEGIN SELECT RAISE(ABORT,'crash'); END",
  );
  await expect(consume(update(1))).rejects.toThrow("crash");
  expect(f.store.history.conversations()).toEqual([]);
  expect(f.send).not.toHaveBeenCalled();
  db.exec("DROP TRIGGER crash");
  await consume(update(1));
  await consume(update(2, { from: { id: 123, is_bot: true }, text: "denied" }));
  await consume({ update_id: 3, edited_message: update(3).message });
  expect(db.prepare("SELECT requestId FROM telegramReceipts WHERE updateId>1").all()).toEqual([
    { requestId: null },
    { requestId: null },
  ]);
  const agentId = f.another();
  const pair = f.connectAgent(agentId);
  const b = f.store.bots.update(agentId, f.b.botId, {
    revision: pair.revision,
    enabled: true,
    settings: f.settings,
    moves: [
      { kind: "all", chatId: "-5", fromAgentId: f.agent.agentId },
      { kind: "private", userId: "10", fromAgentId: f.agent.agentId },
      { kind: "private", userId: "20", fromAgentId: f.agent.agentId },
    ],
  });
  await consume(update(1), b);
  expect(f.store.history.conversations()).toHaveLength(1);
  expect(JSON.stringify(db.prepare("SELECT * FROM telegramInputs").all())).not.toContain("denied");
  service.close();
});
it("recovers a committed start before dispatch only once on the same owner", async () => {
  const { f, service, consume } = await harness();
  const held = vi.spyOn(f.store.history, "afterCommit").mockImplementation(() => {});
  await consume(update(9));
  held.mockRestore();
  service.close();
  expect(f.send).not.toHaveBeenCalled();
  f.reopen();
  f.reopen();
  expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.start")).toHaveLength(1);
});
it("connects actual topic messages to independent turns, steering and new owners", async () => {
  const { f, consume } = await harness();
  const topic = { message_thread_id: 17, is_topic_message: true };
  await consume(update(1, topic));
  const id = f.store.history.conversations()[0].conversationId;
  f.ready(id, true);
  await consume(update(2, { ...topic, chat: { type: "private", id: 10 } }));
  await consume(update(3, { ...topic, from: { id: 20, is_bot: false } }));
  await consume(
    update(4, {
      ...topic,
      text: "@test_bot hi",
      entities: [{ type: "mention", offset: 0, length: 9 }],
    }),
  );
  expect(f.store.history.conversations()).toHaveLength(2);
  expect(f.send.mock.calls.at(-1)?.[0].method).toBe("sessions.steer");
  expect(f.store.turns.queue(id)).toHaveLength(1);
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  expect(f.store.routes.input(f.store.routes.active(id)!.requestId)?.senderId).toBe("20");
});
it.each(["user", "group", "topic"] as const)(
  "limits idle polling to %s discovery and stops after the first candidate",
  async (kind) => {
    const { f, batches, calls } = await harness();
    const b = f.store.bots.update(f.agent.agentId, f.b.botId, {
      revision: f.b.revision,
      enabled: false,
    });
    const d = f.store.bots.discovery.start(b.botId, {
      revision: b.revision,
      kind,
      agentId: f.agent.agentId,
    });
    const code = (id: number, text = d.command) =>
      update(id, {
        chat:
          kind === "user"
            ? { type: "private", id }
            : { type: "supergroup", id: -id, is_forum: true },
        from: { is_bot: false, id },
        ...(kind === "topic" && { message_thread_id: 22, is_topic_message: true }),
        text,
        entities: [{ type: "bot_command", offset: 0, length: text.indexOf(" ") }],
      });
    batches.set(1, [
      [
        update(1),
        code(2, d.command + "!"),
        code(3, d.command.replace(/^\/connect(?:@test_bot)?/, "/connect@other")),
        code(4),
        code(5),
      ],
    ]);
    await expect
      .poll(() => f.store.bots.discovery.get(f.agent.agentId, b.botId, d.id).state)
      .toBe("matched");
    const found = f.store.bots.discovery.get(f.agent.agentId, b.botId, d.id);
    expect(found.candidate?.id).toBe(kind === "user" ? "4" : "-4");
    if (kind === "topic") expect(found.candidate?.topicId).toBe("22");
    const n = calls.length;
    await delay(200);
    expect(calls).toHaveLength(n);
    expect(f.store.history.conversations()).toEqual([]);
    expect(f.store.bots.get(b.botId).status).toBe("idle");
    expect(f.pair().enabled).toBe(false);
    const expired = f.store.bots.discovery.start(b.botId, {
      revision: b.revision,
      kind,
      agentId: f.agent.agentId,
    });
    f.store.bots.db.prepare("UPDATE telegramDiscoveries SET expires=0 WHERE id=?").run(expired.id);
    expect(f.store.bots.discovery.waiting(b.botId)).toBe(false);
  },
);
it.each(["private", "group", "topic"])(
  "keeps local commands scoped, idempotent and available with no approvals in %s",
  async (scope) => {
    const { f, consume } = await harness();
    const b = f.update({
      ...f.settings,
      whoCanApprove: { kind: "nobody" },
      groups: [{ ...f.settings.groups[0], response: "addressed" }],
    });
    const loc =
      scope === "private"
        ? { chat: { type: "private", id: 10 } }
        : scope === "group"
          ? { chat: { type: "group", id: -5 } }
          : { is_topic_message: true, message_thread_id: 7 };
    const cmd = (id: number, text: string, extra: object = {}) =>
      consume(
        update(id, {
          ...loc,
          text,
          entities: [{ type: "bot_command", offset: 0, length: text.length }],
          ...extra,
        }),
        b,
      );
    for (const [index, text] of ["/status", "/queue@test_bot", "/stop", "/new@test_bot"].entries())
      await cmd(index + 1, text);
    await cmd(5, "/status@other");
    await cmd(6, "/new", { forward_origin: {} });
    await cmd(7, "/stop", { from: { id: 99, is_bot: true } });
    await cmd(4, "/new@test_bot");
    expect(
      f.store.bots.db.prepare("SELECT * FROM telegramDelivery WHERE kind='command'").all(),
    ).toHaveLength(4);
    expect(f.store.history.conversations()).toEqual([]);
  },
);
it("reports an unreadable key without mutating connections and resumes on verified recovery", async () => {
  const f = await setup();
  const id = f.b.botId;
  f.reopen();
  const { bots, history } = f.store;
  const open = vi.spyOn(bots.vault, "open").mockImplementation(() => {
    throw new HistoryError("telegram_key_unavailable");
  });
  bots.api = new TelegramApi(f.fake);
  const service = new Telegram(f.store, f.sessions);
  onTestFinished(() => service.close());
  const failed = bots.get(id);
  expect(failed).toMatchObject({
    connections: f.b.connections,
    revision: f.b.revision,
    status: "error",
    diagnostic: expect.stringContaining("telegram.key"),
  });
  expect(history.createConversation(f.agent.agentId).source).toBe("web");
  open.mockRestore();
  f.fake.mockImplementation(async (url) =>
    Response.json({
      ok: true,
      result: (url as string).endsWith("getUpdates")
        ? []
        : { is_bot: true, id: 1, username: "test_bot", url: "" },
    }),
  );
  const recovered = await bots.edit(id, { revision: failed.revision, token: "1:replacement" });
  expect(recovered).toMatchObject({
    connections: f.b.connections,
    status: "connecting",
    diagnostic: null,
  });
  await expect.poll(() => bots.get(id).status).toBe("polling");
  expect(bots.token(id)).toBe("1:replacement");
});

it("fences delayed batches at each activation and deduplicates across edits and restarts", async () => {
  const { f, consume, service } = await harness();
  const { bots } = f.store,
    { botId } = f.b;
  const agentId = f.another();
  f.connectAgent(agentId);
  const settings = {
    ...f.settings,
    private: { enabled: false, users: [] },
    groups: [
      {
        ...f.settings.groups[0],
        topicScope: "selected" as const,
        topics: [{ topicId: "general" }],
      },
    ],
  };
  const boundary = Math.ceil(Date.now() / 1000) + 20;
  const clock = vi.spyOn(bots, "now").mockReturnValue(boundary * 1000 - 1);
  const on = f.update(settings, agentId, botId, true);
  await consume(update(10, { date: boundary - 1 }), on);
  await consume(
    update(11, { date: boundary - 1, message_thread_id: 55, is_topic_message: true }),
    on,
  );
  expect(f.store.history.conversations().map((c) => c.agentId)).toEqual([f.agent.agentId]);
  await consume(update(12, { date: boundary }), on);
  expect(f.store.history.conversations()).toHaveLength(2);
  f.update(settings, agentId, botId, false);
  clock.mockReturnValue((boundary + 30) * 1000);
  const resumed = f.update(settings, agentId, botId, true);
  await consume(update(13, { date: boundary + 10 }), resumed);
  expect(bots.db.prepare("SELECT count(*) n FROM telegramInputs").get()?.n).toBe(2);
  service.close();
  clock.mockRestore();
  const released = bots.disconnect(agentId, botId, resumed.revision);
  f.reopen();
  const next = new Telegram(f.store, f.sessions);
  next.close();
  await next.consume(released, update(12, { date: boundary + 31 }), new AbortController().signal);
  expect(f.store.bots.row(botId).offset).toBe(14);
  expect(f.store.history.conversations()).toHaveLength(2);
});

function directoryMessage(id: number, text: string) {
  return update(id, {
    text,
    entities: [{ type: "bot_command", offset: 0, length: text.indexOf(" ") }],
  });
}
it("listens for setup before any agent exists and stops after the last directory match", async () => {
  const folder = mkdtempSync(join(tmpdir(), "directory-"));
  const store = new Store(join(folder, "test.db")),
    sessions = new Coordinator(store, () => true),
    { bots } = store;
  const calls: string[] = [];
  const batches: unknown[][] = [];
  bots.api = new TelegramApi(async (url) => {
    const method = (url as string).split("/").at(-1)!;
    calls.push(method);
    return Response.json({
      ok: true,
      result:
        method === "getMe"
          ? { is_bot: true, id: 1, username: "test_bot" }
          : method === "getWebhookInfo"
            ? { url: "" }
            : (batches.shift() ?? []),
    });
  });
  const telegram = new Telegram(store, sessions);
  onTestFinished(() => {
    telegram.close();
    sessions.close();
    store.close();
    rmSync(folder, { recursive: true });
  });
  const { botId, revision } = await bots.create("1:token");
  const d = bots.discovery.startDirectory(botId, { kind: "group", revision });
  const m = directoryMessage(3, d.command);
  batches.push([update(1), { update_id: 2, callback_query: { data: "ignored" } }, m, m]);
  await expect.poll(() => bots.discovery.getDirectory(botId, d.id).state).toBe("matched");
  const count = calls.length;
  await delay(150);
  expect(calls).toHaveLength(count);
  expect(new Set(calls)).toEqual(new Set(["getMe", "getWebhookInfo", "getUpdates"]));
  expect(bots.get(botId)).toMatchObject({ connections: [], status: "idle", revision });
  expect(store.history.conversations()).toEqual([]);
  expect(readDirectory(bots.db)).toEqual({ users: [], groups: [] });
  expect(bots.discovery.confirmDirectory(botId, d.id, revision)).toEqual({
    kind: "group",
    chatId: "-5",
    name: null,
  });
  const another = bots.discovery.startDirectory(botId, { kind: "user", revision });
  bots.discovery.cancelDirectory(botId, another.id);
  expect(bots.discovery.waiting(botId)).toBe(false);
});
it("shares active polling with both setup flows and invalidates directory codes on rotation or removal", async () => {
  const { f, consume, calls } = await harness(),
    { bots } = f.store,
    { botId, revision } = f.b;
  await expect.poll(() => bots.get(botId).status).toBe("polling");
  const a = bots.discovery.startDirectory(botId, { kind: "topic", revision });
  const b = bots.discovery.start(botId, { kind: "topic", revision, agentId: f.agent.agentId });
  await consume(directoryMessage(1, a.command));
  await consume(directoryMessage(1, b.command));
  expect(bots.discovery.getDirectory(botId, a.id).state).toBe("matched");
  expect(bots.discovery.get(f.agent.agentId, botId, b.id).state).toBe("waiting");
  await consume(directoryMessage(2, b.command));
  expect(bots.discovery.get(f.agent.agentId, botId, b.id).state).toBe("matched");
  expect(f.store.history.conversations()).toEqual([]);
  expect(f.send).not.toHaveBeenCalled();
  expect(bots.db.prepare("SELECT * FROM telegramDecisions").all()).toEqual([]);
  expect(bots.db.prepare("SELECT * FROM telegramDelivery").all()).toEqual([]);
  await consume(update(3));
  expect(f.store.history.conversations()).toHaveLength(1);
  expect(calls.filter((c) => c.method === "getWebhookInfo")).toHaveLength(1);
  await bots.edit(botId, { revision, token: "1:rotated" });
  expect(bots.discovery.getDirectory(botId, a.id).state).toBe("cancelled");
  bots.remove(botId);
  expect(bots.db.prepare("SELECT * FROM telegramDirectoryDiscoveries").all()).toEqual([]);
});

it("shares management demand with discovery and agent work and stops on last disable", async () => {
  const { f, batches, calls, service } = await harness(),
    { bots } = f.store;
  const { botId: id } = await bots.create("2:new");
  batches.set(2, [
    [
      update(1),
      update(2, { text: "/agents" }),
      { update_id: 3, callback_query: { data: "admin" } },
    ],
  ]);
  const { revision } = await bots.managers.mode(id, 1, true);
  await expect.poll(() => bots.row(id).offset).toBe(4);
  expect(bots.managers.entry(id).status).toBe("ready");
  expect(bots.get(id).status).toBe("idle");
  expect(f.send).not.toHaveBeenCalled();
  expect(calls.filter((c) => c.account === 2).map((c) => c.method)).not.toContain("sendMessage");
  const polls = () => calls.filter((c) => c.account === 2 && c.method === "getUpdates");
  expect(polls()[0].body.allowed_updates).toContain("managed_bot");
  const d = bots.discovery.startDirectory(id, { kind: "user", revision });
  bots.discovery.cancelDirectory(id, d.id);
  expect(bots.managers.entry(id).status).toBe("ready");
  expect((await bots.managers.mode(id, revision, true)).status).toBe("ready");
  expect(calls.filter((c) => c.account === 2 && c.method === "getWebhookInfo")).toHaveLength(1);
  f.connectAgent(f.agent.agentId, id);
  f.update(f.settings, f.agent.agentId, id, true);
  batches.set(2, [[update(4)]]);
  await expect.poll(() => f.store.history.conversations()).toHaveLength(1);
  const off = f.update(f.settings, f.agent.agentId, id, false);
  await expect.poll(() => bots.managers.entry(id).status).toBe("ready");
  service.close();
  const api = bots.api;
  f.reopen();
  f.store.bots.api = api;
  const restarted = new Telegram(f.store, f.sessions);
  onTestFinished(() => restarted.close());
  await expect.poll(() => f.store.bots.managers.entry(id).status).toBe("ready");
  expect(polls().at(-1)?.body.offset).toBe(5);
  await f.store.bots.managers.mode(id, off.revision, false);
  const count = polls().length;
  await delay(150);
  expect(polls()).toHaveLength(count);
});

it("fences stale manager batches and reports a webhook separately from idle status", async () => {
  const f = await setup(),
    { bots } = f.store,
    id = f.b.botId;
  const { revision } = f.update(f.settings, f.agent.agentId, id, false);
  let resolve!: (r: Response) => void;
  const batch = new Promise<Response>((done) => (resolve = done));
  let webhook = false;
  f.fake.mockImplementation(async (url) => {
    if ((url as string).endsWith("getUpdates")) return batch;
    return Response.json({
      ok: true,
      result: {
        is_bot: true,
        id: 1,
        username: "test_bot",
        can_manage_bots: true,
        url: webhook ? "configured" : "",
      },
    });
  });
  const reader = new Telegram(f.store, f.sessions);
  onTestFinished(() => reader.close());
  await bots.managers.mode(id, revision, true);
  await expect.poll(() => bots.managers.entry(id).status).toBe("ready");
  webhook = true;
  f.update(f.settings);
  resolve(Response.json({ ok: true, result: [update(6)] }));
  await expect.poll(() => bots.managers.entry(id).diagnostic).toContain("conflict");
  expect(bots.row(id).offset).toBeNull();
  expect(bots.get(id).status).toBe("idle");
  expect(f.fake.mock.calls.some(([url]) => (url as string).endsWith("deleteWebhook"))).toBe(false);
});

function managed(update_id: number, bot = 3, creator = 10, username = "Child_Bot") {
  return {
    update_id,
    managed_bot: {
      user: { id: creator, is_bot: false, first_name: "Anne" },
      bot: { id: bot, is_bot: true, username, first_name: "New name" },
    },
  };
}
it("commits only scoped observations with receipts, never admitting service messages", async () => {
  const { f, consume, calls } = await harness(),
    { bots } = f.store,
    id = f.b.botId;
  const { revision } = await bots.managers.mode(id, f.b.revision, true);
  await expect.poll(() => bots.managers.entry(id).status).toBe("ready");
  const manager = bots.get(id);
  const input = { revision, name: "Child", username: "child_bot" };
  const request = await bots.requests.start(id, input);
  const read = () => bots.requests.get(id, request.requestId);
  const d = bots.discovery.startDirectory(id, { kind: "topic", revision });
  for (const raw of [
    managed(1, 1),
    managed(2, 3, 10, "otherbot"),
    managed(3, 3, -1),
    update(4, { managed_bot_created: {} }),
    { ...update(5), managed_bot: {} },
    { ...update(6), managed_bot: { ...managed(6).managed_bot, user: { id: 10, is_bot: true } } },
  ])
    await consume(raw, manager);
  expect(read().state).toBe("waiting");
  bots.db.exec(
    "CREATE TRIGGER stop BEFORE UPDATE OF offset ON telegramBots BEGIN SELECT RAISE(ABORT,'stop'); END",
  );
  await expect(consume(managed(7), manager)).rejects.toThrow("stop");
  expect(read().state).toBe("waiting");
  bots.db.exec("DROP TRIGGER stop");
  await consume(managed(7), manager);
  await consume(managed(7, 4), manager);
  const renamed = managed(8);
  renamed.managed_bot.user.first_name = "Changed";
  await consume(renamed, manager);
  expect(read().candidate).toEqual({
    telegramBotId: "3",
    creatorUserId: "10",
    username: "Child_Bot",
    name: "New name",
    creatorName: "Anne",
  });
  expect(bots.row(id).offset).toBe(9);
  expect(f.store.history.conversations()).toEqual([]);
  expect(f.send).not.toHaveBeenCalled();
  expect(bots.list()).toHaveLength(1);
  expect(readDirectory(bots.db)).toEqual({ users: [], groups: [] });
  expect(calls.some((c) => /Token|Reaction/.test(c.method))).toBe(false);
  await consume(managed(9, 3, 11), manager);
  expect(read()).toMatchObject({ state: "invalidated", candidate: null });
  const late = await bots.requests.start(id, input);
  bots.db
    .prepare("UPDATE telegramManagedRequests SET expires=? WHERE requestId=?")
    .run(Date.now(), late.requestId);
  await consume(managed(10), manager);
  expect(bots.requests.get(id, late.requestId).state).toBe("expired");
  const next = await bots.requests.start(id, input);
  await consume(managed(11), manager);
  await consume(managed(12, 4), manager);
  expect(bots.requests.get(id, next.requestId).state).toBe("invalidated");
  await consume(directoryMessage(13, d.command), manager);
  await consume(update(14), manager);
  expect(bots.discovery.getDirectory(id, d.id).state).toBe("matched");
  expect(f.store.history.conversations()).toHaveLength(1);
  expect(bots.row(id).offset).toBe(15);
});

it("replaces a managed credential on the shared reader without losing a route or cursor", async () => {
  const f = await setup(),
    { bots } = f.store,
    id = f.b.botId;
  const manager = (await bots.create("2:manager")).botId;
  const siblingSignals: AbortSignal[] = [];
  const polls: { signal: AbortSignal; offset: number }[] = [];
  f.fake.mockImplementation(async (url, init) => {
    const path = url as string,
      account = path.includes("bot2:") ? 2 : 1;
    if (path.endsWith("getUpdates")) {
      const signal = init!.signal!;
      if (account === 1) polls.push({ signal, offset: JSON.parse(init?.body as string).offset });
      else siblingSignals.push(signal);
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(Error("closed"))),
      );
    }
    return Response.json({
      ok: true,
      result: path.endsWith("replaceManagedBotToken")
        ? "1:replaced"
        : { is_bot: true, id: account, username: "test_bot", url: "", can_manage_bots: true },
    });
  });
  const { revision } = await bots.managers.mode(manager, 1, true);
  bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?,'10',0)").run(id, manager);
  bots.db.prepare("UPDATE telegramBots SET offset=90 WHERE botId=?").run(id);
  const reader = new Telegram(f.store, f.sessions);
  onTestFinished(() => reader.close());
  await expect.poll(() => polls.length + siblingSignals.length).toBe(2);
  const chat = f.start();
  f.ready(chat);
  await bots.rotateToken(id, f.b.revision, revision);
  await expect.poll(() => polls.length).toBe(2);
  expect(polls[0].signal.aborted).toBe(true);
  expect(polls[1].offset).toBe(90);
  expect(siblingSignals).toHaveLength(1);
  expect(siblingSignals[0].aborted).toBe(false);
  expect(f.start()).toBe(chat);
  expect(bots.row(id).generation).toBe(2);
  expect(bots.row(id).secret).not.toContain("1:replaced");
  reader.close();
  f.reopen();
  expect(f.store.bots.token(id)).toBe("1:replaced");
  expect(f.store.bots.row(id).offset).toBe(90);
  expect(f.store.routes.allowed(chat)).toBe(true);
});

import { check } from "./readiness";

async function rejectedReader(method: string, enabled = true) {
  const f = await setup();
  const { bots } = f.store,
    id = f.b.botId;
  const manager = (await bots.create("2:manager")).botId;
  bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?,'10',0)").run(id, manager);
  if (enabled) bots.db.prepare("INSERT INTO telegramManagers VALUES(?,1,NULL)").run(manager);
  const attempts: number[] = [];
  const polls: { offset: number; signal: AbortSignal }[] = [];
  const reject = (error_code = 401, retry_after = 0) =>
    Response.json({ ok: false, error_code, parameters: { retry_after } });
  const ok = (result: unknown) => Response.json({ ok: true, result });
  const lookup = vi.fn<() => Promise<Response>>(async () => ok("1:current"));
  f.fake.mockClear();
  f.fake.mockImplementation(async (url, init) => {
    const path = url as string,
      account = path.includes("bot2:") ? 2 : path.includes("bot3:") ? 3 : 1;
    const name = path.split("/").at(-1);
    if (name === "getManagedBotToken") {
      attempts.push(Date.now());
      return lookup();
    }
    if (path.includes("bot1:token/") && name === method) return reject();
    if (name === "getUpdates") {
      if (account === 1)
        polls.push({ signal: init!.signal!, offset: JSON.parse(init!.body as string).offset });
      return new Promise((_, reject) =>
        init!.signal!.addEventListener("abort", () => reject(Error("closed"))),
      );
    }
    return ok({
      id: account,
      is_bot: true,
      username: "test_bot",
      can_manage_bots: true,
      url: "",
      message_id: 1,
    });
  });
  const start = () => {
    const reader = new Telegram(f.store, f.sessions);
    onTestFinished(() => reader.close());
    return reader;
  };
  return { f, bots, id, manager, start, attempts, polls, lookup, reject, ok };
}

it.each(["getMe", "getWebhookInfo", "getUpdates"])(
  "synchronizes one shared reader on a stored-token 401 at %s",
  async (method) => {
    const { f, bots, id, start, attempts, polls } = await rejectedReader(method);
    const chat = f.start();
    f.ready(chat);
    const before = bots.row(id);
    bots.db.prepare("INSERT INTO telegramReceipts VALUES(?,89,NULL)").run(id);
    bots.db.prepare("UPDATE telegramBots SET offset=90 WHERE botId=?").run(id);
    start();
    await expect.poll(() => polls.length).toBe(1);
    expect(attempts).toHaveLength(1);
    expect(polls[0].offset).toBe(90);
    expect(polls[0].signal.aborted).toBe(false);
    expect(bots.db.prepare("SELECT updateId FROM telegramReceipts").all()).toEqual([
      { updateId: 89 },
    ]);
    expect(bots.row(id)).toMatchObject({
      activations: before.activations,
      generation: 2,
      offset: 90,
    });
    expect(bots.get(id)).toMatchObject({
      status: "polling",
      diagnostic: null,
      connections: f.b.connections,
      revision: f.b.revision + 1,
    });
    expect(f.store.routes.allowed(chat)).toBe(true);
    expect(f.store.history.conversation(chat).messages[0].text).toBe("hello");
    expect(
      f.fake.mock.calls.some(([url]) => (url as string).endsWith("replaceManagedBotToken")),
    ).toBe(false);
  },
);

it.each(["ready", "shutdown", "unlink", "pause"])(
  "waits for the immediate manager and rechecks demand on %s",
  async (outcome) => {
    const { f, bots, id, manager, start, attempts, polls } = await rejectedReader("getMe", false);
    const reader = start();
    await expect.poll(() => bots.get(id).diagnostic).toContain("Restore the manager");
    expect(attempts).toEqual([]);
    if (outcome === "shutdown") reader.close();
    if (outcome === "pause") f.update(f.settings, f.agent.agentId, id, false);
    if (outcome === "unlink") {
      bots.remove(manager);
      await expect.poll(() => bots.get(id).diagnostic).toContain("Change the bot token");
    } else {
      await bots.managers.mode(manager, 1, true);
      if (outcome !== "shutdown")
        await expect.poll(() => bots.managers.entry(manager).status).toBe("ready");
    }
    if (outcome === "ready") await expect.poll(() => polls.length).toBe(1);
    expect(attempts).toHaveLength(outcome === "ready" ? 1 : 0);
  },
);

it("honors the manager's retry delay on transient lookup failure", async () => {
  const { start, attempts, lookup, reject, polls } = await rejectedReader("getMe");
  lookup.mockResolvedValueOnce(reject(429, 2));
  start();
  await expect.poll(() => polls.length, { timeout: 4000 }).toBe(1);
  expect(attempts).toHaveLength(2);
  expect(attempts[1] - attempts[0]).toBeGreaterThanOrEqual(1950);
});

it.each(["same", "candidate", "shutdown", "replacement"])(
  "bounds lookups after %s rejection or cancellation",
  async (cause) => {
    const { f, id, bots, start, attempts, lookup, ok, reject } = await rejectedReader("getMe");
    const transport = f.fake.getMockImplementation()!;
    let release!: (response: Response) => void;
    if (cause === "shutdown")
      lookup.mockReturnValueOnce(
        new Promise((resolve) => {
          release = resolve;
        }),
      );
    if (cause === "same") lookup.mockResolvedValueOnce(ok("1:token"));
    f.fake.mockImplementation(async (url, init) => {
      if ((url as string).includes("1:current/" + (cause === "candidate" ? "getMe" : "getUpdates")))
        return reject();
      return transport(url, init);
    });
    const reader = start();
    if (cause === "shutdown") {
      await expect.poll(() => attempts.length).toBe(1);
      reader.close();
      release(ok("1:current"));
    } else await expect.poll(() => bots.get(id).diagnostic).toContain("rotate the token");
    await delay(100);
    expect(attempts).toHaveLength(1);
    expect(bots.row(id).generation).toBe(cause === "replacement" ? 2 : 1);
  },
);

it("keeps a changed user paused during management-only synchronization and ignores passive checks and events", async () => {
  const { bots, f, id, manager, start, attempts } = await rejectedReader("getMe");
  bots.reportUser(id, manager, "77");
  start();
  await expect.poll(() => bots.managers.entry(manager).status).toBe("ready");
  await check(bots, id);
  bots.requests.observe(bots.get(manager), managed(1, 1, 77).managed_bot);
  expect(attempts).toHaveLength(0);
  expect(bots.get(id).status).toBe("idle");
  bots.db.prepare("INSERT INTO telegramManagers VALUES(?,1,NULL)").run(id);
  bots.changed?.(id);
  await expect.poll(() => bots.managers.entry(id).status).toBe("ready");
  expect(attempts).toHaveLength(1);
  expect(bots.get(id).status).toBe("idle");
  expect(f.pair().enabled).toBe(false);
  expect(bots.managers.entry(id).managedBy?.userChanged).toBe(true);
});

it.each([400, 404, 409, 429, 0])(
  "does not fetch a token after a non-401 failure (%s)",
  async (code) => {
    const { f, bots, id, start, attempts, reject } = await rejectedReader("getMe");
    const transport = f.fake.getMockImplementation()!;
    f.fake.mockImplementation(async (url, init) => {
      if ((url as string).includes("1:token/getMe")) {
        if (!code) throw Error(url as string);
        return reject(code);
      }
      return transport(url, init);
    });
    start();
    await expect.poll(() => bots.get(id).status).toBe("error");
    expect(attempts).toEqual([]);
    expect(bots.token(id)).toBe("1:token");
  },
);

it("discards a lookup when discovery is the only demand and its code is cancelled", async () => {
  const { f, bots, id, start, manager, attempts, lookup, ok } = await rejectedReader("getMe");
  const { revision } = f.update(f.settings, f.agent.agentId, id, false);
  start();
  await expect.poll(() => bots.managers.entry(manager).status).toBe("ready");
  let release!: (response: Response) => void;
  lookup.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const discovery = bots.discovery.startDirectory(id, { kind: "user", revision });
  await expect.poll(() => attempts.length).toBe(1);
  bots.discovery.cancelDirectory(id, discovery.id);
  release(ok("1:current"));
  await delay(50);
  expect(bots.get(id)).toMatchObject({ revision, status: "idle" });
  expect(bots.token(id)).toBe("1:token");
});

it.each(["sendMessage", "setMessageReaction", "editMessageText"])(
  "coalesces a rejected %s with a racing long poll",
  async (method) => {
    const { f, bots, id, start, attempts, polls, reject } = await rejectedReader(method);
    const sibling = bots.insert("3:sibling", { ...f.b.identity, id: "3" });
    f.connectAgent(f.agent.agentId, sibling.botId);
    f.update(f.settings, f.agent.agentId, sibling.botId, true);
    const chat = f.start();
    f.ready(chat);
    if (method === "sendMessage") f.progress(chat, { kind: "stopped", reason: "end_turn" });
    if (method === "editMessageText") {
      f.progress(chat, { kind: "text", text: "first" });
      await f.store.outbox.drain(f.b, new AbortController().signal);
      f.progress(chat, { kind: "text", text: " update" });
    }
    const transport = f.fake.getMockImplementation()!;
    let finishPoll!: (response: Response) => void;
    const poll = new Promise<Response>((resolve) => {
      finishPoll = resolve;
    });
    let siblingSignal: AbortSignal | undefined;
    f.fake.mockImplementation(async (url, init) => {
      const path = url as string;
      if (path.endsWith("1:token/getUpdates")) return poll;
      if (path.endsWith("3:sibling/getUpdates")) siblingSignal = init!.signal!;
      if (path.endsWith("1:token/" + method)) {
        const response = reject();
        setTimeout(() => finishPoll(reject()), 0);
        return response;
      }
      return transport(url, init);
    });
    start();
    await expect.poll(() => polls.length).toBe(1);
    expect(attempts).toHaveLength(1);
    expect(bots.token(id)).toBe("1:current");
    expect(bots.get(sibling.botId).status).toBe("polling");
    expect(siblingSignal?.aborted).toBe(false);
    expect(
      f.fake.mock.calls.filter(([url]) => (url as string).endsWith("/" + method)),
    ).toHaveLength(1);
    expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.start")).toHaveLength(1);
    if (method !== "setMessageReaction")
      expect(f.store.routes.audit(chat).deliveries[0].state).toBe("failed");
  },
);

it("does not repeat a committed decision when a reaction and poll both lose authorization", async () => {
  const { f, bots, id, start, attempts, polls } = await rejectedReader("setMessageReaction");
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
  const turn = f.store.routes.active(chat)!;
  f.sessions.decide(chat, turn.turnId, permissionId, "no", "10");
  const transport = f.fake.getMockImplementation()!;
  f.fake.mockImplementation(async (url, init) =>
    (url as string).endsWith("1:token/getUpdates")
      ? Response.json({ ok: false, error_code: 401 })
      : transport(url, init),
  );
  start();
  await expect.poll(() => polls.length).toBe(1);
  expect(attempts).toHaveLength(1);
  expect(bots.token(id)).toBe("1:current");
  expect(f.store.reviews.get(permissionId)?.choice).toBe("no");
  expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.decide")).toHaveLength(1);
  expect(
    f.fake.mock.calls.filter(([url]) => (url as string).endsWith("/setMessageReaction")),
  ).toHaveLength(1);
});

it("discards a late lookup and replaces stale manager guidance on unlink", async () => {
  const { bots, id, manager, start, attempts, lookup, ok } = await rejectedReader("getMe");
  let release!: (response: Response) => void;
  lookup.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  start();
  await expect.poll(() => attempts.length).toBe(1);
  bots.remove(manager);
  release(ok("1:current"));
  await expect.poll(() => bots.get(id).diagnostic).toContain("Change the bot token");
  expect(bots.token(id)).toBe("1:token");
  expect(bots.managers.entry(id).managedBy).toBeNull();
});

async function typingFixture() {
  const f = await setup();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { bots } = f.store;
  vi.spyOn(bots, "now").mockImplementation(() => Date.now());
  const action = vi.fn(async (_body: object, _signal?: AbortSignal): Promise<unknown> => true);
  const api = vi
    .spyOn(bots.api, "call")
    .mockImplementation(async (_token, method, body = {}, signal) => {
      if (method === "getMe") return { id: 1, is_bot: true, username: "test_bot" };
      if (method === "getWebhookInfo") return { url: "" };
      if (method === "getUpdates")
        return new Promise((_, reject) =>
          signal?.addEventListener("abort", () => reject(Error("closed"))),
        );
      if (method === "sendChatAction") return action(body, signal);
      return { message_id: 1 };
    });
  const reader = new Telegram(f.store, f.sessions);
  onTestFinished(() => reader.close());
  const advance = async (ms = 0) => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  await advance();
  expect(bots.get(f.b.botId).status).toBe("polling");
  const drain = () => f.store.outbox.drain(f.b, new AbortController().signal);
  return { f, action, api, reader, advance, drain };
}

it("renews typing on quiet tools and intermediate sends in the exact private chat or topic", async () => {
  const { f, action, advance, drain } = await typingFixture();
  const id = f.start({ topicId: "77" });
  f.start();
  f.start({ private: true, chatId: "10", topicId: "root" });
  f.start({ private: true, chatId: "10", topicId: "88" });
  expect(action.mock.calls.map(([body]) => body)).toEqual([
    { chat_id: "-5", message_thread_id: 77, action: "typing" },
    { chat_id: "-5", action: "typing" },
    { chat_id: "10", action: "typing" },
    { chat_id: "10", message_thread_id: 88, action: "typing" },
  ]);
  f.ready(id);
  f.progress(id, { kind: "tool", tool: { toolCallId: "a", kind: "read" } });
  await advance(3999);
  expect(action).toHaveBeenCalledTimes(4);
  await advance(1);
  expect(action).toHaveBeenCalledTimes(8);
  await advance(200);
  await drain();
  expect(action).toHaveBeenCalledTimes(9);
  expect(action.mock.calls.at(-1)?.[0]).toEqual({
    chat_id: "-5",
    message_thread_id: 77,
    action: "typing",
  });
  await advance(3800);
  expect(action).toHaveBeenCalledTimes(12);
  await advance(200);
  expect(action).toHaveBeenCalledTimes(13);
});

function permission(f: Awaited<ReturnType<typeof setup>>, id: string) {
  const permissionId = crypto.randomUUID();
  f.progress(id, {
    kind: "permission",
    permission: {
      permissionId,
      expiresAt: Date.now() + 60000,
      tool: { toolCallId: "a", title: "review" },
      options: [{ optionId: "no", kind: "reject_once", name: "No" }],
    },
  });
  return permissionId;
}

it("pauses typing for reviews and reconnects and starts again on promotion or confirmation", async () => {
  const { f, action, advance } = await typingFixture();
  const id = f.start();
  f.ready(id);
  const first = f.store.routes.active(id)!;
  const permissionId = permission(f, id);
  f.start({ senderId: "20" });
  await advance(8000);
  expect(action).toHaveBeenCalledTimes(1);
  f.sessions.decide(id, first.turnId, permissionId, "no");
  f.progress(id, { kind: "resolved", permissionId });
  expect(action).toHaveBeenCalledTimes(2);
  f.store.turns.disconnected(first.turnId, Date.now() + 60000);
  await advance(8000);
  expect(action).toHaveBeenCalledTimes(2);
  f.store.turns.disconnected(first.turnId, null);
  expect(action).toHaveBeenCalledTimes(3);
  f.progress(id, { kind: "stopped", reason: "end_turn" });
  await advance();
  const next = f.store.routes.active(id)!;
  expect(next.turnId).not.toBe(first.turnId);
  expect(action).toHaveBeenCalledTimes(4);
  f.progress(id, { kind: "lost", bindingId: crypto.randomUUID() });
  await advance(8000);
  expect(action).toHaveBeenCalledTimes(4);
  f.sessions.confirm(id, next.turnId);
  expect(action).toHaveBeenCalledTimes(5);
  f.store.turns.cancel(id, next.turnId);
  await advance(8000);
  expect(action).toHaveBeenCalledTimes(5);
});

it.each(["stop", "abandon", "revoke", "close"])(
  "aborts pending typing and drops late callbacks on %s",
  async (mode) => {
    const { f, action, reader, advance } = await typingFixture();
    let resolve!: () => void;
    action.mockReturnValueOnce(
      new Promise<void>((r) => {
        resolve = r;
      }),
    );
    const id = f.start();
    f.ready(id);
    await advance(9000);
    expect(action).toHaveBeenCalledTimes(1);
    const pending = action.mock.calls[0][1]!;
    expect(pending.aborted).toBe(false);
    if (mode === "stop") f.progress(id, { kind: "stopped", reason: "end_turn" });
    if (mode === "abandon") f.store.turns.abandon(f.store.routes.active(id)!.turnId);
    if (mode === "revoke") f.update({ ...f.settings, groups: [] });
    if (mode === "close") reader.close();
    expect(pending.aborted).toBe(true);
    resolve();
    await advance(12000);
    expect(action).toHaveBeenCalledTimes(1);
  },
);

it("drops the old timer on reader restart and resumes only for eligible work", async () => {
  const { f, action, advance, reader } = await typingFixture();
  const id = f.start();
  f.ready(id);
  await advance(1000);
  reader.close();
  const current = new Telegram(f.store, f.sessions);
  onTestFinished(() => current.close());
  await advance();
  expect(action).toHaveBeenCalledTimes(2);
  await advance(3000);
  expect(action).toHaveBeenCalledTimes(2);
  await advance(1000);
  expect(action).toHaveBeenCalledTimes(3);
  const timers = vi.getTimerCount();
  current.close();
  expect(vi.getTimerCount()).toBeLessThan(timers);
  await advance(10000);
  expect(action).toHaveBeenCalledTimes(3);
});

it("keeps replies, reactions and decisions independent of a stalled typing request", async () => {
  const { f, action, api, drain, advance } = await typingFixture();
  let resolve!: () => void;
  action.mockReturnValueOnce(
    new Promise<void>((r) => {
      resolve = r;
    }),
  );
  const id = f.start();
  f.ready(id);
  const { turnId } = f.store.routes.active(id)!;
  f.progress(id, { kind: "text", text: "Checking tests." });
  await drain();
  await f.store.outbox.react(f.b, new AbortController().signal);
  await advance(9000);
  expect(action).toHaveBeenCalledTimes(1);
  expect(api.mock.calls.filter(([, method]) => method === "setMessageReaction")).toHaveLength(1);
  expect(f.store.routes.audit(id).deliveries).toMatchObject([{ kind: "answer", state: "sent" }]);
  const permissionId = permission(f, id);
  f.sessions.decide(id, turnId, permissionId, "no");
  expect(f.store.reviews.get(permissionId)?.choice).toBe("no");
  expect(action.mock.calls[0][1]?.aborted).toBe(true);
  expect(action).toHaveBeenCalledTimes(2);
  resolve();
  await advance(8000);
  expect(action).toHaveBeenCalledTimes(4);
  expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.decide")).toHaveLength(1);
});

it("respects a typing retry delay across sends and pauses and recovers after a network error", async () => {
  const { f, action, advance, drain } = await typingFixture();
  action
    .mockRejectedValueOnce(new TelegramFailure(429, 8))
    .mockRejectedValueOnce(new TelegramFailure(0));
  const id = f.start();
  f.ready(id);
  await advance(1000);
  f.progress(id, { kind: "text", text: "Checking tests." });
  await drain();
  expect(f.store.routes.audit(id).deliveries).toMatchObject([{ kind: "answer", state: "sent" }]);
  const { turnId } = f.store.routes.active(id)!;
  f.store.turns.disconnected(turnId, Date.now() + 60000);
  await advance(1000);
  f.store.turns.disconnected(turnId, null);
  await advance(5999);
  expect(action).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(action).toHaveBeenCalledTimes(2);
  await advance(4000);
  expect(action).toHaveBeenCalledTimes(3);
  const { db } = f.store.bots;
  expect(db.prepare("SELECT text FROM messages ORDER BY sequence").all()).toEqual([
    { text: "hello" },
    { text: "Checking tests." },
  ]);
  expect(db.prepare("SELECT * FROM telegramReceipts").all()).toHaveLength(0);
  expect(f.store.routes.audit(id).deliveries).toHaveLength(1);
});

it("synchronizes a rejected typing credential without replaying the agent request", async () => {
  const { f, bots, id, start, attempts } = await rejectedReader("sendChatAction");
  const chat = f.start();
  f.ready(chat);
  start();
  await expect.poll(() => bots.token(id)).toBe("1:current");
  await expect.poll(() => bots.get(id).status).toBe("polling");
  expect(attempts).toHaveLength(1);
  expect(
    f.fake.mock.calls.filter(([url]) => (url as string).endsWith("1:token/sendChatAction")),
  ).toHaveLength(1);
  expect(f.store.routes.audit(chat).deliveries).toHaveLength(0);
  expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.start")).toHaveLength(1);
});
