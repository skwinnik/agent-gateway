import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { HistoryError } from "../history";
import type { Bots } from "./bots";
import type { Turns } from "../turns";
import { assignments, access, addressed, disposition, effective, type Bot } from "./policy";
import type { Incoming, Location } from "./normalize";
import type { Coordinator } from "../coordinator";

export type Route = {
  conversationId: string;
  botId: string;
  chatId: string;
  topicId: string;
  agentId: string;
  username: string;
  revision: number;
  retired: string | null;
  paused: number;
};
export function where(r: Route): Location {
  return { chatId: r.chatId, topicId: r.topicId, private: !r.chatId.startsWith("-") };
}
export function attributed(m: Incoming) {
  return m.private ? m.text : "Telegram user " + m.senderId + "\n" + m.text;
}
export class Routes {
  constructor(
    readonly bots: Bots,
    readonly turns: Turns,
  ) {
    const onLock = bots.history.onLock;
    bots.history.onLock = (id) => {
      onLock?.(id);
      if (this.route(id)) this.retire(id, "environment");
    };
    bots.reconcile = (old, next) => {
      if (!next)
        this.db
          .prepare(
            "UPDATE telegramDelivery SET state='suppressed' WHERE botId=? AND state='pending'",
          )
          .run(old.botId);
      const index = next && assignments(next.connections);
      for (const route of this.db
        .prepare("SELECT * FROM telegramRoutes WHERE botId=? AND retired IS NULL")
        .all(old.botId) as Route[]) {
        const id = route.conversationId;
        if (!next || index?.owner(where(route))?.agentId !== route.agentId) {
          this.retire(id, next ? "route_changed" : "removed");
          continue;
        }
        const location = where(route),
          before = effective(old, location),
          after = effective(next, location);
        if (!after) this.abandon(id);
        else {
          // Carry a live button forward only while its originating review rights are unchanged.
          if (
            before &&
            isDeepStrictEqual(before.whoCanApprove, after.whoCanApprove) &&
            (location.private || isDeepStrictEqual(before.audience, after.audience))
          ) {
            this.db
              .prepare(
                "UPDATE telegramDecisions SET revision=? WHERE conversationId=? AND state='pending' AND revision=?",
              )
              .run(next.revision, id, old.revision);
          }
          this.prune(id);
          const row = this.active(id);
          if (row && !this.allowed(id, row.requestId)) this.cancelActive(id);
        }
        bots.history.changed(id);
      }
      if (next) this.revalidateDelivery?.(next);
    };
    bots.history.telegramAccess = (id, requestId) => this.allowed(id, requestId);
  }
  revalidateDelivery?: (bot: Bot) => void;
  get db() {
    return this.bots.db;
  }
  route(id: string) {
    return this.db.prepare("SELECT * FROM telegramRoutes WHERE conversationId=?").get(id) as
      | Route
      | undefined;
  }
  audit(id: string): import("../resources").Audit {
    const r = this.route(id);
    if (!r) throw new HistoryError("conversation_not_found");
    const inputs = this.db
      .prepare(
        "SELECT requestId,turnId,originalTurn,messageId,disposition,incoming FROM telegramInputs WHERE conversationId=? ORDER BY position",
      )
      .all(id)
      .map(({ incoming, ...row }) => {
        const { senderId, sender, messageId, text } = JSON.parse(String(incoming)) as Incoming;
        return { ...row, senderId, sender, text, telegramMessageId: messageId };
      });
    const deliveries = this.db
      .prepare(
        "SELECT kind,requestId,state,messageId,diagnostic FROM telegramDelivery WHERE conversationId=? ORDER BY position",
      )
      .all(id);
    const decisions = this.db
      .prepare(
        "SELECT id,turnId,state,source,actor,choice FROM telegramDecisions WHERE conversationId=? ORDER BY rowid",
      )
      .all(id);
    return {
      ...r,
      active: this.allowed(id),
      paused: !!r.paused,
      inputs,
      deliveries,
      decisions,
    } as import("../resources").Audit;
  }
  find(b: Bot, m: Location) {
    return this.db
      .prepare(
        "SELECT * FROM telegramRoutes WHERE botId=? AND chatId=? AND topicId=? AND retired IS NULL",
      )
      .get(b.botId, m.chatId, m.topicId) as Route | undefined;
  }
  input(requestId: string): Incoming | undefined {
    const row = this.db
      .prepare("SELECT incoming FROM telegramInputs WHERE requestId=?")
      .get(requestId);
    return row && JSON.parse(String(row.incoming));
  }
  active(id: string) {
    const row = this.db
      .prepare("SELECT turnId FROM turns WHERE conversationId=? AND finishedAt IS NULL")
      .get(id);
    return row && this.turns.row(String(row.turnId));
  }
  allowed(id: string, requestId?: string) {
    const route = this.route(id);
    if (!route || route.retired) return false;
    const b = this.bots.get(route.botId);
    if (effective(b, where(route))?.agentId !== route.agentId) return false;
    if (!requestId) return true;
    const row = this.db
      .prepare(
        "SELECT incoming,originalTurn,disposition FROM telegramInputs WHERE requestId=? AND conversationId=?",
      )
      .get(requestId, id);
    if (!row || ["discarded", "uncertain", "cancelled"].includes(String(row.disposition)))
      return false;
    const m = JSON.parse(String(row.incoming)) as Incoming,
      p = access(b, m, m.senderId);
    if (!p || p.agentId !== route.agentId) return false;
    if (row.disposition === "started" || addressed(p, m)) return true;
    const original = row.originalTurn && this.turns.row(String(row.originalTurn));
    return !!original && disposition(b, m, this.input(original.requestId)) === "steer";
  }
  canSteer(id: string, requestId: string, turnId: string) {
    const route = this.route(id),
      row = this.active(id),
      m = this.input(requestId);
    if (!route || !row || row.turnId !== turnId || !m || !this.allowed(id, requestId)) return false;
    return disposition(this.bots.get(route.botId), m, this.input(row.requestId)) === "steer";
  }
  private cancelActive(id: string) {
    const row = this.active(id);
    if (!row) return;
    this.db.prepare("UPDATE telegramLive SET blocked=1 WHERE turnId=?").run(row.turnId);
    if (row.state !== "cancelling") this.turns.cancel(id, row.turnId, undefined, true);
    this.db
      .prepare(
        "UPDATE telegramInputs SET disposition='cancelled' WHERE requestId=? AND disposition='started'",
      )
      .run(row.requestId);
  }
  private abandon(id: string) {
    this.cancelActive(id);
    this.db
      .prepare(
        "UPDATE telegramDelivery SET state='unknown',diagnostic='Delivery interrupted' WHERE conversationId=? AND state='sending'",
      )
      .run(id);
    this.db.prepare("DELETE FROM queuedMessages WHERE conversationId=?").run(id);
    this.db
      .prepare("UPDATE telegramInputs SET reaction=disposition WHERE conversationId=?")
      .run(id);
    this.db
      .prepare(
        "DELETE FROM telegramHandles WHERE decisionId IN (SELECT id FROM telegramDecisions WHERE conversationId=?)",
      )
      .run(id);
    this.db
      .prepare(
        "UPDATE telegramInputs SET disposition=CASE WHEN disposition='sent' THEN 'uncertain' ELSE 'discarded' END WHERE conversationId=? AND disposition IN ('queued','steering','sent')",
      )
      .run(id);
    this.db
      .prepare(
        "UPDATE telegramDelivery SET state='suppressed' WHERE conversationId=? AND state='pending'",
      )
      .run(id);
    this.db
      .prepare(
        "UPDATE telegramDecisions SET state='cancelled' WHERE conversationId=? AND state='pending'",
      )
      .run(id);
    this.bots.history.changed(id);
  }
  retire(id: string, reason: string) {
    this.abandon(id);
    this.db
      .prepare("UPDATE telegramRoutes SET retired=coalesce(retired,?) WHERE conversationId=?")
      .run(reason, id);
    this.db
      .prepare("UPDATE agentSessions SET retiredAt=? WHERE conversationId=? AND retiredAt IS NULL")
      .run(new Date(this.bots.now()).toISOString(), id);
  }
  prune(id: string) {
    // A sent correction remains in the queue until the daemon reports its outcome.
    // Once revoked it must never return as a new prompt, even if access is restored.
    for (const row of this.db
      .prepare("SELECT requestId FROM telegramInputs WHERE conversationId=? AND disposition='sent'")
      .all(id)) {
      if (this.allowed(id, String(row.requestId))) continue;
      this.db
        .prepare("DELETE FROM queuedMessages WHERE conversationId=? AND requestId=?")
        .run(id, row.requestId);
      this.db
        .prepare("UPDATE telegramInputs SET disposition='uncertain' WHERE requestId=?")
        .run(row.requestId);
    }
    for (const item of this.turns.queue(id))
      if (!this.allowed(id, item.requestId)) this.turns.removeQueued(id, item.requestId);
  }
  command(botId: string, m: Incoming) {
    return this.bots.history.transaction(() => {
      const b = this.bots.get(botId);
      const policy = access(b, m, m.senderId);
      if (!policy) return;
      const route = this.find(b, m),
        id = route?.conversationId;
      if (route && route.agentId !== policy.agentId) return;
      const current = id ? this.active(id) : undefined;
      const queue = id ? this.turns.queue(id) : [];
      const pause = route?.paused && queue.length ? " (paused)" : "";
      switch (m.command) {
        case "status":
          return (
            (current?.recoverBy ? "Reconnecting" : (current?.state ?? "Idle")) +
            ". Waiting: " +
            queue.length +
            pause +
            "."
          );
        case "queue":
          return queue.length
            ? "Waiting" +
                pause +
                "\n" +
                queue
                  .map(({ requestId }, i) => {
                    const user = this.input(requestId)!;
                    return (
                      i +
                      1 +
                      ". " +
                      user.sender +
                      " (" +
                      user.senderId +
                      ") · message " +
                      user.messageId
                    );
                  })
                  .join("\n")
            : "Queue empty.";
        case "stop":
          if (!current) return "Idle. No active request.";
          if (current.state === "cancelling") return "Stop pending.";
          return this.turns.cancel(current.conversationId, current.turnId).finishedAt
            ? "Stopped before sending."
            : "Stop pending. Earlier actions may still take effect.";
        case "new":
          if (
            current ||
            queue.length ||
            (id &&
              this.db
                .prepare(
                  "SELECT 1 FROM telegramInputs WHERE conversationId=? AND disposition IN ('sent','steering')",
                )
                .get(id))
          )
            return "Cannot reset while a request or queue is pending.";
          if (id) this.retire(id, "reset");
          return "Your next request starts a new conversation.";
      }
    });
  }
  receive(botId: string, m: Incoming, sessions: Coordinator) {
    return this.bots.history.transaction(() => {
      const b = this.bots.get(botId),
        p = access(b, m, m.senderId);
      if (!p || m.command) return;
      const route = this.find(b, m),
        current = route && this.active(route.conversationId);
      const choice = disposition(b, m, current && this.input(current.requestId));
      if (choice === "ignore") return;
      const agent = this.bots.history.agents().find((a) => a.agentId === p.agentId);
      if (
        !agent?.available ||
        (route && route.agentId !== agent.agentId) ||
        (!current && sessions.availability(agent.daemonId) !== "available")
      )
        return { unavailable: true as const };
      const code = sessions.telegramFailure(agent, route?.conversationId);
      if (code) return { unavailable: true as const, code };
      const id =
        route?.conversationId ??
        this.bots.history.createConversation(agent.agentId, "telegram").conversationId;
      if (!route)
        this.db
          .prepare(
            "INSERT INTO telegramRoutes(conversationId,botId,username,chatId,topicId,agentId,revision) VALUES(?,?,?,?,?,?,?)",
          )
          .run(
            id,
            b.botId,
            b.identity.usernames[0],
            m.chatId,
            m.topicId,
            agent.agentId,
            b.revision,
          );
      const requestId = randomUUID();
      this.db
        .prepare(
          "INSERT INTO telegramInputs(requestId,conversationId,incoming,disposition,originalTurn) VALUES(?,?,?,'queued',?)",
        )
        .run(requestId, id, JSON.stringify(m), current?.turnId ?? null);
      const item = { requestId, text: m.text };
      if (current || this.turns.head(id)) {
        this.turns.enqueue(id, item, true);
        if (current && choice === "steer") sessions.steer(current, requestId);
      } else sessions.admitTelegram(id, item);
      return { conversationId: id, requestId };
    });
  }
}
