import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { promptText } from "@agent-gateway/protocol";
import type { Coordinator } from "../coordinator";
import type { Store } from "../store";
import { HistoryError } from "../history";
import { TelegramFailure } from "./api";
import { normalize } from "./normalize";
import { access, hasEnabledConnection, type Bot } from "./policy";

const packet = z.object({
  update_id: z.int().nonnegative(),
  managed_bot: z.unknown().optional(),
  message: z.unknown().optional(),
  callback_query: z.unknown().optional(),
});
export class Telegram {
  private readers = new Map<string, AbortController>();
  private closed = false;
  constructor(
    readonly store: Store,
    readonly sessions: Coordinator,
  ) {
    const { bots } = store;
    bots.changed = (id) => this.refresh(id);
    for (const b of bots.list()) this.refresh(b.botId);
  }
  close() {
    this.closed = true;
    this.store.bots.changed = undefined;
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
    if (!b || this.closed) return;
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
          for (const raw of batch) {
            if (signal.aborted) return;
            await this.consume(bots.get(id, b.revision), raw, signal);
          }
          if (!batch.length) await delay(100, undefined, { signal });
        }
      } catch (error) {
        if (signal.aborted) return;
        const code = error instanceof TelegramFailure ? error.code : 0;
        const fatal = error instanceof HistoryError && error.code !== "telegram_unavailable";
        const diagnostic = fatal
          ? error.message
          : code === 409
            ? "Polling conflict. Stop the other consumer."
            : code === 429
              ? "Rate limited. Waiting to retry."
              : "Telegram unavailable. Check connectivity.";
        if (manager) bots.managers.health(id, diagnostic);
        if (active || bots.discovery.waiting(id)) bots.health(b, "error", diagnostic);
        else bots.health(b, "idle", null);
        if (fatal || code === 409 || code === 401) return;
        const retry = error instanceof TelegramFailure ? error.retryAfter : 0;
        await delay(
          Math.max(retry * 1000, Math.min(60000, 1000 * 2 ** retries++) + Math.random() * 500),
          undefined,
          { signal },
        ).catch(() => undefined);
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
                "Agent unavailable. Check the target and send a new request when it is online.",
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
