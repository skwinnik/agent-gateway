import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Routes } from "./routes";
import { where } from "./routes";
import type { Location } from "./normalize";
import { access, type Bot } from "./policy";
import { TelegramFailure } from "./api";
import { LiveProgress, split } from "./progress";

export { split } from "./progress";
type Target = Location & { senderId: string; messageId?: string };
type QueueOptions = {
  key?: string;
  firstPart?: number;
  extra?: object;
  decisionId?: string;
};
export function destination(m: Pick<Location, "chatId" | "topicId">) {
  return {
    chat_id: m.chatId,
    ...(!["general", "root"].includes(m.topicId) && { message_thread_id: Number(m.topicId) }),
  };
}
export type Delivery = {
  id: string;
  botId: string;
  agentId: string | null;
  conversationId: string | null;
  requestId: string | null;
  senderId: string;
  chatId: string;
  topicId: string;
  kind: string;
  body: string;
  state: string;
  retryAt: number | null;
  decisionId: string | null;
  messageId: string | null;
};
export class Outbox {
  readonly progress = new LiveProgress(this);
  activity?: (botId: string, conversationId: string, sent?: boolean) => void;
  rejected?: (b: Bot, signal: AbortSignal) => void;
  rejectCredential(b: Bot, signal: AbortSignal, error: unknown) {
    if (!signal.aborted && error instanceof TelegramFailure && error.code === 401)
      this.rejected?.(b, signal);
  }
  constructor(readonly routes: Routes) {
    routes.revalidateDelivery = (b) => {
      for (const d of this.db
        .prepare("SELECT * FROM telegramDelivery WHERE botId=? AND state IN ('pending','sending')")
        .all(b.botId) as Delivery[]) {
        if (!this.valid(b, d)) {
          if (d.state === "sending") this.record(d, "unknown", "Delivery interrupted");
          else
            this.db.prepare("UPDATE telegramDelivery SET state='suppressed' WHERE id=?").run(d.id);
        }
      }
      for (const row of this.db
        .prepare(`SELECT i.conversationId,i.requestId FROM telegramInputs i JOIN telegramRoutes r USING(conversationId)
        WHERE r.botId=? AND r.retired IS NULL AND i.disposition IN ('started','queued','steered') AND i.reaction IS NOT i.disposition`)
        .all(b.botId)) {
        if (!routes.allowed(String(row.conversationId), String(row.requestId)))
          this.db
            .prepare("UPDATE telegramInputs SET reaction=disposition WHERE requestId=?")
            .run(row.requestId);
      }
    };
  }
  get db() {
    return this.routes.db;
  }
  queue(
    botId: string,
    m: Target,
    text: string,
    kind: string,
    conversationId?: string,
    requestId?: string,
    { key = randomUUID(), firstPart = 0, extra, decisionId }: QueueOptions = {},
  ) {
    const agentId = conversationId
      ? this.routes.route(conversationId)?.agentId
      : access(this.routes.bots.get(botId), m, m.senderId)?.agentId;
    const parts = split(text);
    for (const [index, part] of parts.entries()) {
      const body = {
        ...destination(m),
        text: part,
        link_preview_options: { is_disabled: true },
        ...(m.messageId && {
          reply_parameters: { message_id: Number(m.messageId), allow_sending_without_reply: true },
        }),
        ...(index === parts.length - 1 && extra),
      };
      this.db
        .prepare(
          `INSERT OR IGNORE INTO telegramDelivery(id,botId,conversationId,chatId,topicId,senderId,requestId,kind,body,state,decisionId,agentId) VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?)`,
        )
        .run(
          key + "/" + (firstPart + index),
          botId,
          conversationId ?? null,
          m.chatId,
          m.topicId,
          m.senderId,
          requestId ?? null,
          kind,
          JSON.stringify(body),
          decisionId ?? null,
          agentId ?? null,
        );
    }
    return key + "/" + (firstPart + parts.length - 1);
  }
  capture(id: string, turnId: string) {
    const r = this.routes.route(id);
    if (r && this.activity)
      this.routes.bots.history.afterCommit(() => this.activity?.(r.botId, id));
    if (!r || r.retired || !this.routes.allowed(id)) return;
    const row = this.routes.turns.scoped(id, turnId);
    if (!row.finishedAt) return;
    const m = this.routes.input(row.requestId);
    if (!m) return;
    const live = this.db.prepare("SELECT blocked FROM telegramLive WHERE turnId=?").get(turnId);
    if (live?.blocked || !this.routes.allowed(id, row.requestId)) return;
    let text: string;
    if (row.state === "outcome_unknown")
      text = "Execution outcome unknown. Check Chats before retrying.";
    else if (row.stopReason === "cancelled" || row.state === "cancelled_before_send")
      text = "Stopped. Earlier actions may still have taken effect.";
    else if (row.state === "failed") text = "The request failed. Check Chats for its status.";
    else if (live) {
      const hasText = this.db
        .prepare("SELECT 1 FROM telegramDelivery WHERE requestId=? AND kind='answer'")
        .get(row.requestId);
      if (hasText && row.stopReason === "end_turn") return;
      text = hasText ? "" : "The agent finished without a text reply.";
      if (row.stopReason !== "end_turn")
        text += (text ? "\n" : "") + "The agent stopped before completing the request.";
    } else {
      // Turns admitted before live delivery was installed keep their original final-only contract.
      const answer = this.db
        .prepare(
          "SELECT text FROM turnMessages tm JOIN messages m USING(messageId) WHERE tm.turnId=? AND m.role='assistant' ORDER BY m.sequence",
        )
        .all(turnId)
        .map((row) => String(row.text))
        .join("");
      text = answer.trim() ? answer : "The agent finished without a text reply.";
      if (row.stopReason !== "end_turn")
        text += "\nThe agent stopped before completing the request.";
    }
    this.queue(r.botId, m, text, "answer", id, row.requestId, {
      key: live ? turnId + "/outcome" : turnId,
    });
  }
  recover(botId: string) {
    const interrupted = this.db
      .prepare("SELECT * FROM telegramDelivery WHERE botId=? AND state='sending'")
      .all(botId) as Delivery[];
    for (const delivery of interrupted) this.record(delivery, "unknown", "Delivery interrupted");
  }
  valid(b: Bot, d: Delivery) {
    if (!d.agentId || d.botId !== b.botId) return false;
    const route = d.conversationId ? this.routes.route(d.conversationId) : undefined;
    if (d.conversationId && !route) return false;
    if (d.kind === "answer" || d.kind === "tools") {
      if (!route || route.chatId !== d.chatId || route.topicId !== d.topicId || !d.requestId)
        return false;
      const source = this.routes.input(d.requestId);
      if (
        !source ||
        source.senderId !== d.senderId ||
        source.chatId !== d.chatId ||
        source.topicId !== d.topicId
      )
        return false;
      if (
        d.messageId &&
        !this.db
          .prepare(`SELECT 1 FROM telegramParts p JOIN telegramBlocks b ON b.id=p.block
        JOIN telegramLive l USING(turnId) JOIN turns t USING(turnId)
        WHERE p.id=? AND l.blocked=0 AND t.requestId=? AND t.conversationId=?`)
          .get(d.id, d.requestId, d.conversationId)
      )
        return false;
    }
    if (
      route &&
      (route.retired ||
        route.botId !== b.botId ||
        !this.routes.allowed(route.conversationId, d.requestId ?? undefined))
    )
      return false;
    const loc = route
      ? where(route)
      : { chatId: d.chatId, topicId: d.topicId, private: !d.chatId.startsWith("-") };
    return access(b, loc, d.senderId)?.agentId === d.agentId;
  }
  private record(
    d: Delivery,
    state: string,
    diagnostic?: string,
    messageId?: string,
    retryAt?: number,
  ) {
    const history = this.routes.bots.history;
    history.transaction(() => {
      if (state === "sent" || state === "pending") {
        const part = this.db
          .prepare("SELECT revision,sending,confirmed FROM telegramParts WHERE id=?")
          .get(d.id);
        if (part) {
          // A rate limit leaves the last confirmed version in Telegram.
          const confirmed = state === "sent" ? JSON.parse(d.body).text : part.confirmed;
          this.db
            .prepare("UPDATE telegramParts SET confirmed=?,sending=NULL WHERE id=?")
            .run(confirmed, d.id);
          if (part.revision !== part.sending) {
            const latest = this.db
              .prepare("SELECT body FROM telegramDelivery WHERE id=?")
              .get(d.id)!;
            state = JSON.parse(String(latest.body)).text === confirmed ? "sent" : "pending";
            if (state === "sent") diagnostic = undefined;
          }
        }
      }
      this.db
        .prepare(
          "UPDATE telegramDelivery SET state=?,diagnostic=?,messageId=coalesce(?,messageId),retryAt=? WHERE id=?",
        )
        .run(state, diagnostic ?? null, messageId ?? null, retryAt ?? null, d.id);
      if (state === "failed" || state === "unknown") {
        const prefix = d.id.slice(0, d.id.lastIndexOf("/") + 1);
        this.db
          .prepare(
            "UPDATE telegramDelivery SET state='suppressed' WHERE substr(id,1,?)=? AND state='pending' AND position>(SELECT position FROM telegramDelivery WHERE id=?)",
          )
          .run(prefix.length, prefix, d.id);
      }
      if (d.conversationId) history.changed(d.conversationId);
    });
  }
  async react(b: Bot, signal: AbortSignal) {
    const { bots } = this.routes;
    const pending = this.db
      .prepare(`SELECT i.conversationId,i.requestId,i.disposition FROM telegramInputs i JOIN telegramRoutes r USING(conversationId)
    WHERE r.botId=? AND r.retired IS NULL AND i.disposition IN ('started','queued','steered') AND i.reaction IS NOT i.disposition ORDER BY position LIMIT 1`)
      .get(b.botId);
    if (!pending) return 200;
    const requestId = String(pending.requestId),
      id = String(pending.conversationId);
    const m = this.routes.input(requestId)!;
    const emoji =
      pending.disposition === "started" ? "👀" : pending.disposition === "queued" ? "✍️" : "⚡";
    // Record the attempt before dispatch. A concurrent reader restart must not replay it.
    const reaction = this.db.prepare("UPDATE telegramInputs SET reaction=? WHERE requestId=?");
    reaction.run(pending.disposition, requestId);
    if (this.routes.allowed(id, requestId)) {
      try {
        await bots.api.call(
          bots.token(b.botId),
          "setMessageReaction",
          {
            chat_id: m.chatId,
            message_id: Number(m.messageId),
            reaction: [{ type: "emoji", emoji }],
          },
          signal,
        );
      } catch (error) {
        if (signal.aborted) return 0;
        if (error instanceof TelegramFailure && error.code === 429) {
          reaction.run(null, requestId);
          return Math.max(1000, error.retryAfter * 1000);
        }
        this.rejectCredential(b, signal, error);
        if (!signal.aborted)
          bots.health(b, "polling", "Reactions unavailable. Use /status and /queue.");
      }
    }
    return 0;
  }
  reviewAllowed?: (b: Bot, d: Delivery, signal: AbortSignal) => Promise<boolean>;
  private readonly editAfter = new Map<string, number>();
  private next(botId: string, now: number) {
    const waiting = new Set<string>();
    for (const row of this.db
      .prepare("SELECT * FROM telegramDelivery WHERE botId=? AND state='pending' ORDER BY position")
      .iterate(botId)) {
      const d = row as Delivery;
      if (d.retryAt && d.retryAt > now) return;
      if (d.conversationId && !d.decisionId) {
        if (waiting.has(d.conversationId)) continue;
        if (d.messageId && (this.editAfter.get(botId + "/" + d.chatId) ?? 0) > now) {
          waiting.add(d.conversationId);
          continue;
        }
      }
      return d;
    }
  }
  async drain(b: Bot, signal: AbortSignal) {
    const { bots } = this.routes;
    for (const [key, until] of this.editAfter) if (until <= bots.now()) this.editAfter.delete(key);
    while (!signal.aborted) {
      const d = this.next(b.botId, bots.now());
      if (!d) return;
      const approved = !d.decisionId || (await this.reviewAllowed?.(b, d, signal));
      if (signal.aborted) return;
      const live = bots.get(b.botId);
      if (live.revision !== b.revision) return;
      if (
        !this.db.prepare("SELECT 1 FROM telegramDelivery WHERE id=? AND state='pending'").get(d.id)
      )
        continue;
      if (
        !approved ||
        !this.valid(live, d) ||
        (d.decisionId &&
          !this.db
            .prepare(
              "SELECT 1 FROM telegramDecisions WHERE id=? AND state='pending' AND expires>? AND revision=?",
            )
            .get(d.decisionId, bots.now(), live.revision))
      ) {
        this.record(d, "suppressed");
        continue;
      }
      const token = bots.token(b.botId);
      const body = JSON.parse(d.body);
      const method =
        d.kind === "clear"
          ? "editMessageReplyMarkup"
          : d.messageId
            ? "editMessageText"
            : "sendMessage";
      const payload = d.messageId
        ? {
            chat_id: d.chatId,
            message_id: Number(d.messageId),
            text: body.text,
            link_preview_options: body.link_preview_options,
          }
        : body;
      bots.history.transaction(() => {
        this.db.prepare("UPDATE telegramDelivery SET state='sending' WHERE id=?").run(d.id);
        this.db.prepare("UPDATE telegramParts SET sending=revision WHERE id=?").run(d.id);
      });
      if (d.messageId) this.editAfter.set(d.botId + "/" + d.chatId, bots.now() + 1000);
      const current = () =>
        !signal.aborted &&
        !!this.db
          .prepare("SELECT 1 FROM telegramDelivery WHERE id=? AND state='sending'")
          .get(d.id) &&
        bots.get(b.botId).revision === b.revision;
      try {
        const result = await bots.api.call(token, method, payload, signal);
        if (!current()) return;
        const sent = z.object({ message_id: z.int().positive() }).parse(result);
        if (d.messageId && d.messageId !== String(sent.message_id)) throw new TelegramFailure(0);
        this.record(d, "sent", undefined, String(sent.message_id));
        if (method === "sendMessage" && this.activity) {
          const route = this.routes.find(live, {
            chatId: d.chatId,
            topicId: d.topicId,
            private: !d.chatId.startsWith("-"),
          });
          if (route) this.activity(d.botId, route.conversationId, true);
        }
      } catch (e) {
        if (!current()) return;
        if (e instanceof TelegramFailure && e.code === 401) {
          this.record(d, "failed", "Telegram rejected the bot token. Check bot status.");
          this.rejectCredential(b, signal, e);
          return;
        }
        if (e instanceof TelegramFailure && e.code === 429) {
          if (!this.valid(bots.get(b.botId), d)) {
            this.record(d, "suppressed");
            continue;
          }
          this.record(
            d,
            "pending",
            "Rate limited",
            undefined,
            bots.now() + 1000 * Math.max(e.retryAfter, 1),
          );
          return;
        }
        if (e instanceof TelegramFailure && e.code >= 400 && e.code < 500)
          this.record(d, "failed", "Check chat permissions and topic availability.");
        else this.record(d, "unknown", "Delivery unconfirmed. Verify in Telegram.");
      }
    }
  }
}
