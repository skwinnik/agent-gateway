import { it, expect } from "vite-plus/test";
import { setup } from "./fixture";
import type { Permission } from "@agent-gateway/protocol";

function permission(): Permission {
  return {
    permissionId: crypto.randomUUID(),
    expiresAt: Date.now() + 60000,
    tool: { toolCallId: "tool", title: "Run command", command: "echo hello", paths: ["/tmp/file"] },
    options: [
      { optionId: "yes", kind: "allow_always", name: "Always" },
      { optionId: "no", kind: "reject_once", name: "No" },
    ],
  };
}
it.each([true, false])(
  "claims once across Telegram and management, Telegram first %s",
  async (first) => {
    const f = await setup(),
      id = f.start();
    f.ready(id);
    const turn = f.store.routes.active(id)!,
      a = permission(),
      b = permission();
    for (const p of [a, b]) f.progress(id, { kind: "permission", permission: p });
    const decide = (tg: boolean, option = "yes") =>
      f.sessions.decide(id, turn.turnId, a.permissionId, option, tg ? "20" : undefined);
    expect(() => decide(first, "other")).toThrow();
    expect(decide(first).permissions).toHaveLength(1);
    expect(() => decide(!first)).toThrow();
    expect(f.store.reviews.get(a.permissionId)?.source).toBe(first ? "telegram" : "management");
    expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.decide")).toHaveLength(1);
    f.store.turns.cancel(id, turn.turnId);
    expect(() => f.sessions.decide(id, turn.turnId, b.permissionId, "yes", "20")).toThrow();
    expect(f.store.reviews.get(b.permissionId)?.state).toBe("cancelled");
  },
);
it.each(["continue", "decline", "expiry", "revocation"])(
  "shares context claims on %s",
  async (mode) => {
    const f = await setup(),
      id = f.start();
    f.ready(id);
    f.progress(id, { kind: "stopped", reason: "end_turn" });
    f.start({ text: "pending" });
    const turn = f.store.routes.active(id)!;
    f.progress(id, { kind: "lost", bindingId: crypto.randomUUID() });
    if (mode === "expiry") {
      f.store.bots.db.exec("UPDATE turns SET choiceBy=1");
      f.store.turns.expire();
    }
    if (mode === "decline") f.store.turns.cancel(id, turn.turnId, "20");
    if (mode === "continue") f.sessions.confirm(id, turn.turnId);
    if (mode === "revocation") f.update({ ...f.settings, whoCanApprove: { kind: "nobody" } });
    expect(() => f.sessions.confirm(id, turn.turnId, "20")).toThrow();
    if (mode === "revocation") f.sessions.confirm(id, turn.turnId);
    expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.continue")).toHaveLength(
      mode === "continue" || mode === "revocation" ? 1 : 0,
    );
  },
);
import { TelegramApi } from "./api";
import type { Reviewers } from "./policy";
import { normalize } from "./normalize";
async function reviewing(policy: Reviewers = { kind: "everyone" }, mcp = false) {
  const f = await setup();
  const b = f.update({ ...f.settings, whoCanApprove: policy });
  const id = f.start();
  f.ready(id);
  const p = permission();
  if (mcp)
    f.store.turns.ask(f.store.routes.active(id)!.turnId, {
      ...p,
      origin: "mcp",
      server: "Private Tasks",
      remoteTool: "write",
      arguments: '{"id":"argument-only"}',
      options: [
        { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject_once", name: "Reject once", kind: "reject_once" },
      ],
    });
  else f.progress(id, { kind: "permission", permission: p });
  const signal = new AbortController().signal;
  const sent: {
    text: string;
    chat_id: string;
    reply_markup?: { inline_keyboard: { callback_data: string }[][] };
  }[] = [];
  let url = "",
    member = true;
  f.store.bots.api = new TelegramApi(async (path, options) => {
    const method = (path as string).split("/").at(-1),
      body = JSON.parse(options?.body as string);
    if (method === "sendMessage") sent.push(body);
    if (method === "answerCallbackQuery") url = body.url ?? "";
    return Response.json({
      ok: true,
      result:
        method === "getChatMember"
          ? member
            ? { status: "member", user: { id: body.user_id, is_bot: false } }
            : {}
          : { message_id: sent.length },
    });
  });
  const drain = () => f.store.outbox.drain(f.store.bots.get(b.botId), signal);
  await drain();
  const click = async (index: number, actor: number, choice = 0, chat?: number) => {
    url = "";
    const msg = sent[index],
      chatId = chat ?? Number(msg.chat_id);
    const action = await f.store.reviews.action(
      f.store.bots.get(b.botId),
      {
        id: "cb",
        from: { id: actor, is_bot: false },
        data: msg.reply_markup!.inline_keyboard[choice][0].callback_data,
        message: {
          message_id: index + 1,
          chat: { id: chatId, type: chatId < 0 ? "supergroup" : "private", is_forum: chatId < 0 },
          from: { is_bot: true, id: 1 },
        },
      },
      undefined,
      f.sessions,
      signal,
    );
    f.store.history.transaction(() => action?.());
    return url;
  };
  const open = async (link: string, actor: number) => {
    const text = "/start " + new URL(link).searchParams.get("start");
    const m = normalize(
      {
        chat: { id: actor, type: "private" },
        from: { id: actor, is_bot: false },
        message_id: 72,
        text,
        date: 1,
        entities: [{ type: "bot_command", offset: 0, length: 6 }],
      },
      b.identity,
    )!;
    const action = await f.store.reviews.action(b, undefined, m, f.sessions, signal);
    f.store.history.transaction(() => action?.());
    await drain();
  };
  return {
    f,
    id,
    p,
    b,
    sent,
    open,
    click,
    drain,
    deny: () => {
      member = false;
    },
  };
}
it.each([0, 1])(
  "requires exact origin, private review and one explicit option %i",
  async (option) => {
    const { f, id, p, sent, open, click } = await reviewing();
    expect(sent[0].text).not.toContain("echo hello");
    expect(await click(0, 20, 0, -6)).toBe("");
    const link = await click(0, 20);
    await open(link, 30);
    expect(sent).toHaveLength(1);
    await open(link, 20);
    await open(link, 20);
    expect(sent).toHaveLength(2);
    expect(sent[1].chat_id).toBe("20");
    expect(sent[1]).toMatchObject({ protect_content: true });
    expect(sent[1].text).toMatch(/^Request 1\nSender 10\nChat -5\nTopic general\nTool request\n/);
    expect(sent[1].text).toContain("echo hello");
    expect(sent[1].text).toContain("/tmp/file");
    expect(sent[1].text).toContain('1. "Always" (allow_always)\n2. "No" (reject_once)');
    expect(sent[1].reply_markup?.inline_keyboard).toHaveLength(2);
    expect(f.store.history.conversations()).toHaveLength(1);
    await click(1, 30);
    expect(f.store.reviews.get(p.permissionId)?.state).toBe("pending");
    await click(1, 20, option);
    await click(1, 20, option);
    expect(f.store.routes.audit(id).decisions[0]).toMatchObject({
      state: "claimed",
      source: "telegram",
      actor: "20",
      choice: p.options[option].optionId,
    });
    expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.decide")).toHaveLength(1);
  },
);
it("fails closed on missing membership or disabled reviewers while management can still decide", async () => {
  const { f, id, p, sent, open, click, deny } = await reviewing({
    kind: "selected",
    users: ["20"],
  });
  expect(await click(0, 10)).toBe("");
  await open(await click(0, 20), 20);
  expect(sent).toHaveLength(2);
  deny();
  await click(1, 20);
  expect(f.store.reviews.get(p.permissionId)?.state).toBe("pending");
  f.update({ ...f.settings, whoCanApprove: { kind: "nobody" } });
  await click(1, 20);
  f.sessions.decide(id, f.store.routes.active(id)!.turnId, p.permissionId, "yes");
  expect(f.store.reviews.get(p.permissionId)?.source).toBe("management");
});
it("offers no keyboard with Nobody, and checks authorship on review", async () => {
  expect((await reviewing({ kind: "nobody" })).sent).toEqual([]);
  const { click } = await reviewing({ kind: "author" });
  expect(await click(0, 20)).toBe("");
  expect(await click(0, 10)).toContain("review_");
});
it("rejects old buttons after restart and a policy change", async () => {
  const { f, click, p } = await reviewing();
  f.reopen();
  f.update({ ...f.settings, whoCanApprove: { kind: "nobody" } });
  expect(await click(0, 20)).toBe("");
  expect(f.store.reviews.get(p.permissionId)?.state).toBe("pending");
});
it.each(["telegram", "management"])(
  "announces %s resolution in the group and removes both keyboards",
  async (source) => {
    const { f, id, p, open, click, drain, sent } = await reviewing();
    await open(await click(0, 20), 20);
    if (source === "management")
      f.sessions.decide(id, f.store.routes.active(id)!.turnId, p.permissionId, "yes");
    else await click(1, 20);
    await drain();
    expect(sent.at(-1)).toMatchObject({
      chat_id: "-5",
      text: expect.stringContaining("Decision recorded"),
    });
    expect(
      f.store.routes.audit(id).deliveries.filter((d) => d.kind === "clear" && d.state === "sent"),
    ).toHaveLength(2);
    expect(f.store.routes.audit(id).decisions[0].source).toBe(source);
  },
);
it("keeps decisions independent across topics when review delivery fails", async () => {
  const f = await setup();
  const ids = [f.start(), f.start({ topicId: "7" })];
  for (const id of ids) {
    f.ready(id);
    f.progress(id, { kind: "permission", permission: permission() });
  }
  f.store.bots.api = new TelegramApi(async () => Response.json({ ok: false, error_code: 403 }));
  await f.store.outbox.drain(f.b, new AbortController().signal);
  const a = f.store.routes.audit(ids[0]).decisions[0];
  f.sessions.decide(ids[0], a.turnId, a.id, "no");
  expect(f.store.routes.audit(ids[1]).decisions[0].state).toBe("pending");
});

it("keeps a group review scoped to its agent across independent private edits", async () => {
  const { f, click, open, sent, drain, p, id } = await reviewing();
  const agentId = f.another(),
    { revision } = f.connectAgent(agentId);
  f.store.bots.update(agentId, f.b.botId, {
    revision,
    enabled: true,
    settings: { ...f.settings, groups: [], whoCanApprove: { kind: "nobody" } },
    moves: [
      { kind: "private", userId: "10", fromAgentId: f.agent.agentId },
      { kind: "private", userId: "20", fromAgentId: f.agent.agentId },
    ],
  });
  const link = await click(0, 20);
  expect(link).toContain("review_");
  f.update({ ...f.settings, groups: [], busy: "queue" }, agentId);
  await open(link, 20);
  expect(sent).toHaveLength(2);
  expect(sent[1].chat_id).toBe("20");
  expect(f.store.history.conversations().map((c) => c.conversationId)).toEqual([id]);
  await click(1, 20);
  expect(f.store.reviews.get(p.permissionId)).toMatchObject({ state: "claimed", actor: "20" });
  await drain();
  expect(sent.at(-1)?.chat_id).toBe("-5");
});
it("invalidates approvals on a disabled pair while another connection stays live", async () => {
  const { f, click, open, p, id } = await reviewing();
  const link = await click(0, 20);
  await open(link, 20);
  const other = f.another();
  f.connectAgent(other);
  const { revision } = f.exception(other, "50");
  f.store.bots.update(f.agent.agentId, f.b.botId, { revision, enabled: false });
  await click(1, 20);
  expect(f.store.reviews.get(p.permissionId)?.state).toBe("cancelled");
  expect(f.store.routes.audit(id).active).toBe(false);
  expect(f.receive()).toBeUndefined();
  expect(f.store.routes.route(f.start({ topicId: "50" }))?.agentId).toBe(other);
});

it("invalidates old review links and buttons after a topic moves away and back", async () => {
  const { f, click, open, sent, p } = await reviewing();
  const link = await click(0, 20);
  const agentId = f.another();
  f.connectAgent(agentId);
  const { revision } = f.exception(agentId);
  f.store.bots.disconnect(agentId, f.b.botId, revision);
  await open(link, 20);
  expect(await click(0, 20)).toBe("");
  expect(sent).toHaveLength(1);
  expect(f.store.reviews.get(p.permissionId)?.state).toBe("cancelled");
});

it.each(["absent", "edited", "cleared"])(
  "keeps the same private fresh-session review with %s instructions",
  async (mode) => {
    const f = await setup();
    const target = { private: true, chatId: "10", topicId: "root" };
    const h = f.store.history;
    const a =
      mode === "absent"
        ? f.agent
        : h.editAgent(f.agent, { instructions: { text: "policy-sentinel", mode: "append" } });
    const id = f.start(target);
    f.ready(id);
    f.progress(id, { kind: "stopped", reason: "end_turn" });
    if (mode !== "absent")
      h.editAgent(a, {
        instructions: mode === "edited" ? { text: "edited-sentinel", mode: "replace" } : null,
      });
    f.start({ ...target, text: "pending question" });
    f.progress(id, { kind: "lost", bindingId: crypto.randomUUID() });
    const row = f.store.bots.db
      .prepare("SELECT body FROM telegramDelivery WHERE kind='details'")
      .get();
    const review = JSON.parse(String(row?.body));
    expect(review.text).toContain(
      'Start a fresh session with the pending message? The chat’s original instructions still apply if set. Earlier messages won’t be sent.\n"pending question"',
    );
    expect(JSON.stringify(review)).not.toContain("sentinel");
  },
);

it.each(["revoked", "management", "membership", "expired", "telegram"])(
  "keeps MCP decisions private and single-use on %s",
  async (mode) => {
    const { f, id, p, sent, open, click, deny, drain } = await reviewing(
      { kind: "selected", users: ["20"] },
      true,
    );
    const row = f.store.routes.active(id)!;
    expect(await click(0, 10)).toBe("");
    await open(await click(0, 20), 20);
    expect(sent[1]).toMatchObject({ chat_id: "20", protect_content: true });
    expect(sent[1].text).toContain(
      'MCP server "Private Tasks"\nTool "write"\nArguments\n{"id":"argument-only"}',
    );
    expect(sent[1].text).not.toContain("Always");
    await click(1, 30);
    expect(f.store.reviews.get(p.permissionId)?.state).toBe("pending");
    if (mode === "membership") deny();
    if (mode === "revoked") f.store.turns.revokeMcp(row.turnId, p.permissionId);
    if (mode === "expired") {
      f.store.bots.db.exec("UPDATE turnPermissions SET expiresAt=1");
      f.store.turns.expire();
    }
    if (mode === "management") f.sessions.decide(id, row.turnId, p.permissionId, "reject_once");
    await click(1, 20);
    await click(1, 20);
    const decision = f.store.reviews.get(p.permissionId)!;
    expect(decision.source).toBe(
      mode === "telegram" ? "telegram" : mode === "management" ? "management" : null,
    );
    expect(f.send.mock.calls.some(([cmd]) => cmd.method === "sessions.decide")).toBe(false);
    if (mode === "membership") {
      f.update({ ...f.settings, whoCanApprove: { kind: "nobody" } });
      f.sessions.decide(id, row.turnId, p.permissionId, "reject_once");
    }
    f.progress(id, {
      kind: "tool",
      tool: {
        toolCallId: "external",
        kind: "execute",
        status: "completed",
        title: "raw result",
        command: "argument-only",
      },
    });
    await drain();
    expect(JSON.stringify(sent.filter((m) => m.chat_id === "-5"))).not.toMatch(
      /Private Tasks|argument-only|raw result/,
    );
    expect(
      JSON.stringify(f.store.bots.db.prepare("SELECT body FROM telegramDelivery").all()),
    ).not.toContain("argument-only");
  },
);
it("withholds MCP review links from Nobody without disabling Chats", async () => {
  const { f, id, p, sent } = await reviewing({ kind: "nobody" }, true);
  expect(sent).toEqual([]);
  expect(
    f.sessions.decide(id, f.store.routes.active(id)!.turnId, p.permissionId, "reject_once")
      .permissions,
  ).toEqual([]);
});
