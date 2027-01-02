import type { Permission } from "@agent-gateway/protocol";
import { freshContextQuestion } from "../resources";
import { HistoryError } from "../history";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Coordinator } from "../coordinator";
import { RuntimeError } from "@agent-gateway/protocol";
import { origin, user, location, type Incoming } from "./normalize";
import { effective, canReview, type Bot } from "./policy";
import type { Outbox } from "./delivery";
import { where, type Route } from "./routes";

export type Decision = {
  id: string;
  turnId: string;
  conversationId: string;
  expires: number;
  state: string;
  revision: number;
  actor: string | null;
  source: string | null;
  choice: string | null;
};
const callback = z.object({
  id: z.string(),
  from: user,
  message: origin.extend({ from: user }),
  data: z.string().max(64),
});
const code = () => randomBytes(24).toString("base64url");
const safe = (value: unknown) =>
  JSON.stringify(value).replace(/[\p{Cf}]/gu, (c) => "\\u{" + c.codePointAt(0)!.toString(16) + "}");
type Handle = {
  decisionId: string;
  deliveryId: string;
  actor: string | null;
  choice: string | null;
  expires: number;
};
export class Reviews {
  constructor(readonly outbox: Outbox) {
    outbox.reviewAllowed = async (b, d, signal) => {
      if (!d.decisionId || !d.conversationId) return false;
      const decision = this.get(d.decisionId),
        r = this.routes.route(d.conversationId);
      if (
        !decision ||
        !r ||
        decision.state !== "pending" ||
        decision.revision !== b.revision ||
        decision.expires <= this.now
      )
        return false;
      if (d.kind === "review") return true;
      return (
        this.eligible(b, r, decision, d.senderId) && (await this.member(b, r, d.senderId, signal))
      );
    };
    this.routes.turns.claim = (id, key, choice, actor) => this.claim(id, key, choice, actor);
  }
  get routes() {
    return this.outbox.routes;
  }
  get db() {
    return this.outbox.db;
  }
  get now() {
    return this.routes.bots.now();
  }
  get(key: string) {
    return this.db.prepare("SELECT * FROM telegramDecisions WHERE id=?").get(key) as
      | Decision
      | undefined;
  }
  eligible(b: Bot, r: Route, d: Decision, actor: string) {
    const row = this.routes.active(r.conversationId);
    if (
      !row ||
      row.turnId !== d.turnId ||
      row.recoverBy ||
      row.deadline <= this.now ||
      d.expires <= this.now ||
      d.state !== "pending" ||
      d.revision !== b.revision ||
      r.retired ||
      r.botId !== b.botId ||
      !this.routes.allowed(r.conversationId, row.requestId)
    )
      return false;
    const m = this.routes.input(row.requestId);
    return !!m && canReview(b, where(r), actor, m.senderId);
  }
  private claim(id: string, key: string, choice: string, actor?: string) {
    const route = this.routes.route(id);
    if (!route) return;
    const d = this.get(key);
    if (
      !d ||
      d.conversationId !== id ||
      d.state !== "pending" ||
      d.expires <= this.now ||
      (actor && !this.eligible(this.routes.bots.get(route.botId), route, d, actor))
    )
      throw new HistoryError(key === d?.turnId ? "turn_conflict" : "permission_conflict");
    this.db
      .prepare(
        "UPDATE telegramDecisions SET state='claimed',source=?,actor=?,choice=? WHERE id=? AND state='pending'",
      )
      .run(actor ? "telegram" : "management", actor ?? null, choice, key);
  }
  capture(id: string, turnId?: string) {
    const r = this.routes.route(id);
    if (!r || r.retired) return;
    const row = turnId ? this.routes.turns.scoped(id, turnId) : this.routes.active(id);
    if (!row) return;
    const b = this.routes.bots.get(r.botId);
    const pending = new Map<string, Permission | undefined>();
    if (row.state === "awaiting_permission")
      for (const p of this.routes.turns.view(row).permissions) pending.set(p.permissionId, p);
    if (row.state === "awaiting_context" && row.choiceBy) pending.set(row.turnId, undefined);
    for (const d of this.db
      .prepare("SELECT * FROM telegramDecisions WHERE turnId=? AND state='pending'")
      .all(row.turnId) as Decision[]) {
      if (!pending.has(d.id))
        this.db
          .prepare("UPDATE telegramDecisions SET state=? WHERE id=?")
          .run(d.expires <= this.now ? "expired" : "cancelled", d.id);
    }
    for (const d of this.db
      .prepare(
        "SELECT * FROM telegramDecisions WHERE turnId=? AND announced=0 AND state!='pending'",
      )
      .all(row.turnId) as Decision[]) {
      this.revoke(d.id);
      const m = this.routes.input(row.requestId);
      this.db.prepare("UPDATE telegramDecisions SET announced=1 WHERE id=?").run(d.id);
      if (m && this.routes.allowed(id, row.requestId))
        this.outbox.queue(
          r.botId,
          m,
          d.state === "claimed"
            ? "Decision recorded through " +
                (d.source === "telegram" ? "Telegram" : "management") +
                "."
            : "Decision " + d.state + ".",
          "resolution",
          id,
          row.requestId,
          { key: "resolution-" + d.id },
        );
    }
    for (const [key, p] of pending) {
      const expires = Math.min(row.deadline, p?.expiresAt ?? row.choiceBy!);
      const prior = this.get(key);
      if (prior?.revision === b.revision) continue;
      this.db
        .prepare(
          `INSERT INTO telegramDecisions(id,conversationId,turnId,expires,state,revision) VALUES(?,?,?,?,'pending',?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision WHERE state='pending'`,
        )
        .run(key, id, row.turnId, expires, b.revision);
      if (prior) this.revoke(key);
      const d = this.get(key)!;
      const m = this.routes.input(row.requestId);
      if (!m || d.state !== "pending") continue;
      const policy = effective(b, m)?.whoCanApprove;
      if (
        !policy ||
        policy.kind === "nobody" ||
        (policy.kind === "selected" && !policy.users.some((u) => canReview(b, m, u, m.senderId)))
      )
        continue;
      if (m.private) {
        if (canReview(b, m, m.senderId, m.senderId)) this.details(r, d, m.senderId, m);
      } else
        this.offer(r, d, m, "A decision is waiting. Review it privately or in Chats.", [
          { text: "Review", choice: null },
        ]);
    }
  }
  private revoke(key: string) {
    for (const sent of this.db
      .prepare(
        "SELECT * FROM telegramDelivery WHERE decisionId=? AND state='sent' AND json_extract(body,'$.reply_markup') IS NOT NULL",
      )
      .all(key)) {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO telegramDelivery(id,botId,conversationId,chatId,topicId,senderId,agentId,kind,body,state) VALUES(?,?,?,?,?,?,?,'clear',?,'pending')`,
        )
        .run(
          "clear-" + String(sent.id),
          sent.botId,
          sent.conversationId,
          sent.chatId,
          sent.topicId,
          sent.senderId,
          sent.agentId,
          JSON.stringify({
            chat_id: sent.chatId,
            message_id: Number(sent.messageId),
            reply_markup: { inline_keyboard: [] },
          }),
        );
    }
    this.db.prepare("DELETE FROM telegramHandles WHERE decisionId=?").run(key);
    this.db
      .prepare(`UPDATE telegramDelivery SET body=json_remove(body,'$.text')
      WHERE decisionId=? AND kind='details' AND EXISTS(
        SELECT 1 FROM turnPermissions WHERE permissionId=? AND origin='mcp')`)
      .run(key, key);
    this.db
      .prepare(
        "UPDATE telegramDelivery SET state='suppressed' WHERE decisionId=? AND state='pending'",
      )
      .run(key);
  }
  private offer(
    r: Route,
    d: Decision,
    target: Pick<Incoming, "chatId" | "topicId" | "senderId" | "private" | "messageId">,
    text: string,
    buttons: { text: string; choice: string | null }[],
    actor?: string,
  ) {
    const keys = buttons.map(() => code());
    const inline_keyboard = buttons.map((btn, i) => [{ text: btn.text, callback_data: keys[i] }]);
    const deliveryId = this.outbox.queue(
      r.botId,
      target,
      text,
      actor ? "details" : "review",
      r.conversationId,
      this.routes.turns.scoped(r.conversationId, d.turnId).requestId,
      { extra: { reply_markup: { inline_keyboard }, protect_content: true }, decisionId: d.id },
    );
    for (const [i, btn] of buttons.entries())
      this.db
        .prepare("INSERT INTO telegramHandles VALUES(?,?,?,?,?,?)")
        .run(keys[i], d.id, deliveryId, actor ?? null, btn.choice, d.expires);
  }
  private details(r: Route, d: Decision, actor: string, target: Incoming) {
    const row = this.routes.turns.scoped(r.conversationId, d.turnId);
    const m = this.routes.input(row.requestId)!;
    const header = `Request ${m.messageId}\nSender ${m.senderId}\nChat ${r.chatId}\nTopic ${r.topicId}\n`;
    const p = this.routes.turns.view(row).permissions.find((p) => p.permissionId === d.id);
    if (p && "origin" in p && p.origin === "mcp") {
      this.offer(
        r,
        d,
        target,
        header +
          "MCP server " +
          safe(p.server) +
          "\nTool " +
          safe(p.remoteTool) +
          "\nArguments\n" +
          p.arguments,
        p.options.map((option) => ({ text: option.name, choice: option.optionId })),
        actor,
      );
      return;
    }
    if (p) {
      const options = p.options.map((o, i) => i + 1 + ". " + safe(o.name) + " (" + o.kind + ")");
      this.offer(
        r,
        d,
        target,
        header +
          "Tool request\n" +
          safe(p.tool) +
          "\n" +
          options.join("\n") +
          "\nAlways choices can affect future requests.",
        p.options.map((o, i) => ({
          text: i + 1 + ". " + o.kind.replaceAll("_", " "),
          choice: o.optionId,
        })),
        actor,
      );
    } else if (d.id === row.turnId && row.state === "awaiting_context") {
      this.offer(
        r,
        d,
        target,
        header + freshContextQuestion + "\n" + safe(m.text),
        [
          { text: "Start fresh", choice: "continue" },
          { text: "Decline", choice: "decline" },
        ],
        actor,
      );
    }
  }
  private async member(b: Bot, r: Route, actor: string, signal: AbortSignal) {
    if (where(r).private) return true;
    const { bots } = this.routes;
    const raw = await bots.api
      .call(
        bots.token(b.botId),
        "getChatMember",
        { chat_id: r.chatId, user_id: Number(actor) },
        signal,
      )
      .catch((error: unknown) => this.outbox.rejectCredential(b, signal, error));
    const result = z
      .object({ status: z.string(), user, is_member: z.boolean().optional() })
      .safeParse(raw).data;
    return (
      !!result &&
      !result.user.is_bot &&
      String(result.user.id) === actor &&
      (["creator", "administrator", "member"].includes(result.status) ||
        (result.status === "restricted" && result.is_member === true))
    );
  }
  async action(
    b: Bot,
    raw: unknown,
    m: Incoming | undefined,
    sessions: Coordinator,
    signal: AbortSignal,
  ) {
    const cb = callback.safeParse(raw).data;
    const start =
      m?.command === "start" && m.private && m.argument?.startsWith("review_") ? m : undefined;
    if (!cb && !start) return;
    const actor = cb ? String(cb.from.id) : start!.senderId;
    const key = cb?.data ?? start!.argument!.slice(7);
    const { bots } = this.routes;
    const token = bots.token(b.botId);
    const answer = (url?: string) => {
      if (cb)
        bots.history.afterCommit(() => {
          void bots.api
            .call(
              token,
              "answerCallbackQuery",
              {
                callback_query_id: cb.id,
                ...(url ? { url } : { text: "Check the current decision in Chats." }),
              },
              signal,
            )
            .catch((error: unknown) => this.outbox.rejectCredential(b, signal, error));
        });
    };
    const lookup = () => {
      const handle = this.db.prepare("SELECT * FROM telegramHandles WHERE handle=?").get(key) as
        | Handle
        | undefined;
      if (!handle || handle.expires <= this.now || (handle.actor && handle.actor !== actor)) return;
      const d = this.get(handle.decisionId);
      const r = d && this.routes.route(d.conversationId);
      if (!r || !d || signal.aborted || r.retired || !this.eligible(bots.get(b.botId), r, d, actor))
        return;
      const delivery = this.db
        .prepare("SELECT * FROM telegramDelivery WHERE id=? AND botId=? AND state='sent'")
        .get(handle.deliveryId, b.botId);
      if (!delivery) return;
      if (cb) {
        const loc = location(cb.message);
        if (
          cb.from.is_bot ||
          !cb.message.from.is_bot ||
          String(cb.message.from.id) !== b.identity.id ||
          !loc ||
          loc.chatId !== delivery.chatId ||
          loc.topicId !== delivery.topicId ||
          String(cb.message.message_id) !== delivery.messageId ||
          (delivery.kind === "review" && !!handle.actor)
        )
          return;
      } else if (!handle.actor || handle.choice !== null || delivery.kind !== "review") return;
      return { handle, r, d };
    };
    const initial = lookup();
    if (!initial || !(await this.member(b, initial.r, actor, signal))) return () => answer();
    return () => {
      if (signal.aborted) return;
      const current = lookup();
      if (!current) return answer();
      const { handle, r, d } = current;
      if (start) {
        this.db.prepare("DELETE FROM telegramHandles WHERE handle=?").run(key);
        this.details(r, d, actor, start);
        bots.history.changed(r.conversationId);
        return;
      }
      if (handle.choice === null) {
        const link = code();
        this.db
          .prepare("INSERT INTO telegramHandles VALUES(?,?,?,?,NULL,?)")
          .run(link, d.id, handle.deliveryId, actor, Math.min(d.expires, this.now + 120000));
        return answer("https://t.me/" + b.identity.usernames[0] + "?start=review_" + link);
      }
      try {
        if (d.id !== d.turnId)
          sessions.decide(d.conversationId, d.turnId, d.id, handle.choice, actor);
        else if (handle.choice === "continue") sessions.confirm(d.conversationId, d.turnId, actor);
        else if (handle.choice === "decline")
          this.routes.turns.cancel(d.conversationId, d.turnId, actor);
      } catch (e) {
        if (!(e instanceof HistoryError || e instanceof RuntimeError)) throw e;
      }
      answer();
    };
  }
}
