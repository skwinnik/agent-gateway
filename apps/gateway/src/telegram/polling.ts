import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { promptText } from "@agent-gateway/protocol";
import type { Coordinator } from "../coordinator";
import type { Store } from "../store";
import { HistoryError } from "../history";
import { TelegramFailure, telegramFailure } from "./api";
import { Typing } from "./typing";
import { normalize } from "./normalize";
import { access, hasEnabledConnection, type Bot } from "./policy";

const packet = z.object({
  update_id: z.int().nonnegative(),
  managed_bot: z.unknown().optional(),
  message: z.unknown().optional(),
  callback_query: z.unknown().optional(),
});
function backoff(attempt: number, retryAfter = 0) {
  return Math.max(retryAfter * 1000, Math.min(60000, 1000 * 2 ** attempt) + Math.random() * 500);
}
type Rejection = {
  bot: Bot;
  generation: number;
  manager: string;
  signal: AbortSignal;
  waiting: boolean;
};
export class Telegram {
  private rejections = new Map<string, Rejection>();
  private synchronized = new Map<string, number>();
  private readers = new Map<string, AbortController>();
  private typing = new Map<string, Typing>();
  private closed = false;
  constructor(
    readonly store: Store,
    readonly sessions: Coordinator,
  ) {
    const { bots } = store;
    store.outbox.rejected = (b, signal) => this.rejected(b, signal);
    store.outbox.activity = (botId, id, sent) => this.typing.get(botId)?.update(id, sent);
    bots.changed = (id, generation) => {
      // A replacement rejected before its first successful poll must not start a lookup loop.
      if (generation !== undefined) this.synchronized.set(id, generation);
      else this.synchronized.delete(id);
      this.refresh(id);
    };
    bots.managers.onReady = (id) => {
      for (const pending of this.rejections.values()) {
        if (
          pending.waiting &&
          pending.manager === id &&
          bots.managers.entry(id).status === "ready"
        ) {
          pending.waiting = false;
          void this.synchronize(pending);
        }
      }
    };
    for (const b of bots.list()) this.refresh(b.botId);
  }
  close() {
    this.closed = true;
    this.store.outbox.rejected = undefined;
    this.store.outbox.activity = undefined;
    this.store.bots.changed = undefined;
    this.store.bots.managers.onReady = undefined;
    this.rejections.clear();
    this.synchronized.clear();
    for (const [id, controller] of this.readers) {
      controller.abort();
      this.store.bots.managers.reset(id);
    }
    this.readers.clear();
  }
  private refresh(id: string) {
    const { bots } = this.store;
    const b = bots.list().find((b) => b.botId === id);
    this.readers.get(id)?.abort();
    this.readers.delete(id);
    this.rejections.delete(id);
    if (!b || this.closed) {
      this.synchronized.delete(id);
      for (const [child, pending] of this.rejections)
        if (pending.manager === id) this.refresh(child);
      return;
    }
    const active = hasEnabledConnection(b),
      manager = bots.managers.listening(id);
    bots.managers.reset(id);
    if (!active && !manager && !bots.discovery.waiting(id)) {
      if (b.status !== "idle") bots.health(b, "idle", null);
      return;
    }
    if (active && b.status !== "connecting") bots.health(b, "connecting", null);
    if (!active && manager && b.status !== "idle") bots.health(b, "idle", null);
    const controller = new AbortController();
    this.readers.set(id, controller);
    void this.poll(b, active, manager, controller.signal).finally(() => {
      controller.abort();
      if (this.readers.get(id) === controller) this.readers.delete(id);
    });
  }
  private rejected(b: Bot, signal: AbortSignal) {
    const { bots } = this.store,
      id = b.botId;
    if (signal.aborted || this.readers.get(id)?.signal !== signal) return;
    const { managedBy } = bots.managers.entry(id);
    const generation = bots.row(id).generation;
    this.readers.get(id)?.abort();
    this.store.outbox.recover(id);
    if (!managedBy) {
      this.failure(b, "Telegram rejected the token. Change the bot token.");
      return;
    }
    const controller = new AbortController();
    this.readers.set(id, controller);
    const pending = {
      bot: b,
      generation,
      manager: managedBy.managerBotId,
      signal: controller.signal,
      waiting: false,
    };
    this.rejections.set(id, pending);
    if (this.synchronized.get(id) === generation) {
      this.failure(
        b,
        "Telegram rejected the synchronized token. Check the manager and rotate the token.",
      );
      return;
    }
    void this.synchronize(pending);
  }
  private failure(b: Bot, diagnostic: string) {
    const { bots } = this.store;
    if (bots.managers.listening(b.botId)) bots.managers.health(b.botId, diagnostic);
    if (hasEnabledConnection(b) || bots.discovery.waiting(b.botId))
      bots.health(b, "error", diagnostic);
    else bots.health(b, "idle", null);
  }
  private async synchronize(pending: Rejection) {
    const { bots } = this.store,
      { bot: b, generation, manager, signal } = pending,
      id = b.botId;
    const current = () =>
      !signal.aborted &&
      bots.managers.entry(id).managedBy?.managerBotId === manager &&
      bots.row(id).generation === generation &&
      bots.get(id).revision === b.revision &&
      (hasEnabledConnection(b) || bots.managers.listening(id) || bots.discovery.waiting(id));
    for (let attempt = 0; current(); attempt++) {
      const parent = bots.managers.entry(manager);
      if (parent.status !== "ready") {
        this.failure(b, "Telegram rejected the token. Restore the manager to synchronize it.");
        pending.waiting = true;
        return;
      }
      this.failure(b, "Telegram rejected the token. Synchronizing through the manager.");
      try {
        await bots.synchronize(b, generation, signal);
        return;
      } catch (error) {
        if (!current()) return;
        const latest = bots.managers.entry(manager);
        if (latest.status !== "ready") continue;
        const failure = telegramFailure(error);
        const transient =
          latest.revision !== parent.revision ||
          (failure && (failure.code === 0 || failure.code === 429 || failure.code >= 500));
        if (!transient || attempt >= 2) {
          this.failure(b, "Token synchronization failed. Check the manager and rotate the token.");
          return;
        }
        this.failure(b, "Token synchronization delayed. Waiting to retry.");
        await delay(backoff(attempt, failure?.retryAfter), undefined, { signal }).catch(
          () => undefined,
        );
      }
    }
  }
  private async feedback(b: Bot, signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        const retry = await this.store.outbox.react(b, signal);
        await delay(retry, undefined, { signal });
      } catch {
        if (signal.aborted) return;
        await delay(1000);
      }
    }
  }
  private async outgoing(b: Bot, signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        await this.store.outbox.drain(b, signal);
      } catch {
        if (signal.aborted) return;
      }
      await delay(200, undefined, { signal }).catch(() => undefined);
    }
  }
  private async poll(b: Bot, active: boolean, manager: boolean, signal: AbortSignal) {
    const { bots } = this.store,
      id = b.botId;
    let retries = 0,
      started = false;
    const needed = () => active || manager || bots.discovery.waiting(id);
    while (!signal.aborted && needed()) {
      try {
        const token = bots.token(id);
        const { identity, canManage } = await bots.api.inspect(token, signal);
        if (signal.aborted) return;
        if (identity.id !== b.identity.id) throw new HistoryError("telegram_identity_mismatch");
        const webhook = z
          .object({ url: z.string() })
          .parse(await bots.api.call(token, "getWebhookInfo", {}, signal));
        if (signal.aborted) return;
        if (webhook.url) throw new TelegramFailure(409);
        if (manager) {
          bots.requests.expire();
          bots.managers.health(
            id,
            canManage ? null : new HistoryError("telegram_manager_unavailable").message,
          );
        }
        if (active && !started) {
          started = true;
          this.store.outbox.recover(id);
          const typing = new Typing(this.store.outbox, b, signal);
          this.typing.set(id, typing);
          signal.addEventListener(
            "abort",
            () => {
              typing.close();
              this.typing.delete(id);
            },
            { once: true },
          );
          for (const row of this.store.turns.pending()) {
            if (this.store.routes.route(row.conversationId)?.botId === id)
              typing.update(row.conversationId);
          }
          void this.outgoing(b, signal);
          void this.feedback(b, signal);
        }
        bots.health(b, active ? "polling" : "idle", null, identity);
        const recheck = bots.now() + 60000;
        while (!signal.aborted && needed()) {
          if (manager && bots.now() >= recheck) break;
          if (manager && !canManage && !active && !bots.discovery.waiting(id)) return;
          const row = bots.row(id);
          const offset =
            row.lastUpdate && bots.now() - row.lastUpdate > 6 * 86400000
              ? undefined
              : (row.offset ?? undefined);
          const batch = z
            .array(z.unknown())
            .max(50)
            .parse(
              await bots.api.call(
                bots.token(id),
                "getUpdates",
                {
                  offset,
                  timeout: active || manager ? 25 : 5,
                  limit: 50,
                  allowed_updates:
                    manager && canManage
                      ? ["message", "callback_query", "managed_bot"]
                      : ["message", "callback_query"],
                },
                signal,
              ),
            );
          if (signal.aborted) return;
          retries = 0;
          this.synchronized.delete(id);
          for (const raw of batch) {
            if (signal.aborted) return;
            await this.consume(bots.get(id, b.revision), raw, signal);
          }
          if (!batch.length) await delay(100, undefined, { signal });
        }
      } catch (error) {
        if (signal.aborted) return;
        const failure = telegramFailure(error);
        if (failure?.code === 401) {
          this.rejected(b, signal);
          return;
        }
        const code = error instanceof TelegramFailure ? error.code : 0;
        const fatal = error instanceof HistoryError && error.code !== "telegram_unavailable";
        const diagnostic = fatal
          ? error.message
          : code === 409
            ? "Polling conflict. Stop the other consumer."
            : code === 429
              ? "Rate limited. Waiting to retry."
              : "Telegram unavailable. Check connectivity.";
        this.failure(b, diagnostic);
        if (fatal || code === 409) return;
        await delay(backoff(retries++, failure?.retryAfter), undefined, { signal }).catch(
          () => undefined,
        );
      }
    }
  }
  async consume(b: Bot, raw: unknown, signal: AbortSignal) {
    const packetData = packet.safeParse(raw).data;
    if (!packetData || signal.aborted) return;
    const { update_id, message } = packetData,
      { bots, history, routes } = this.store,
      id = b.botId;
    const management =
      "managed_bot" in packetData ||
      (!!message && typeof message === "object" && "managed_bot_created" in message);
    const m = management ? undefined : normalize(message, b.identity);
    const review =
      !management &&
      (packetData.callback_query || m?.command === "start") &&
      hasEnabledConnection(b) &&
      !bots.db
        .prepare("SELECT 1 FROM telegramReceipts WHERE botId=? AND updateId=?")
        .get(id, update_id)
        ? await this.store.reviews.action(b, packetData.callback_query, m, this.sessions, signal)
        : undefined;
    if (signal.aborted) return;
    history.transaction(() => {
      bots.get(id, b.revision);
      const fresh = bots.db
        .prepare("INSERT OR IGNORE INTO telegramReceipts(botId,updateId) VALUES(?,?)")
        .run(id, update_id).changes;
      if (fresh) {
        const row = bots.row(id);
        // Both discovery flows use the receipt transaction, even before a bot has an agent.
        const policy =
          m && m.command !== "connect" && hasEnabledConnection(b) && access(b, m, m.senderId);
        if (management) bots.requests.observe(b, packetData.managed_bot);
        else if (m?.command === "connect") bots.discovery.observe(b, m);
        else if (review) review();
        else if (
          policy &&
          m &&
          m.date >= Math.ceil(bots.activated(row, policy.agentId) / 1000) &&
          promptText.safeParse(m.text).success
        ) {
          if (m.command) {
            const notice = routes.command(id, m);
            if (notice) this.store.outbox.queue(id, m, notice, "command");
          } else {
            const result = routes.receive(id, m, this.sessions);
            if (result?.unavailable)
              this.store.outbox.queue(
                id,
                m,
                result.code === "unsupported_daemon"
                  ? "Agent unavailable (unsupported_daemon). Ask the operator to check the daemon version and connection."
                  : result.code === "provider_key_unavailable"
                    ? "Provider access unavailable. Ask the operator to check Providers."
                    : "Agent unavailable. Check the target and send a new request when it is online.",
                "notice",
              );
            if (result?.requestId)
              bots.db
                .prepare("UPDATE telegramReceipts SET requestId=? WHERE botId=? AND updateId=?")
                .run(result.requestId, id, update_id);
          }
        }
      }
      const { offset, lastUpdate } = bots.row(id);
      if (
        offset === null ||
        update_id >= offset ||
        (lastUpdate && bots.now() - lastUpdate > 6 * 86400000)
      )
        bots.db
          .prepare("UPDATE telegramBots SET offset=?,lastUpdate=? WHERE botId=?")
          .run(update_id + 1, bots.now(), id);
    });
  }
}
