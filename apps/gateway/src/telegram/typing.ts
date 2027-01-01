import { TelegramFailure } from "./api";
import { destination, type Outbox } from "./delivery";
import type { Bot } from "./policy";
import type { Route } from "./routes";

type Activity = {
  turnId: string;
  timer?: NodeJS.Timeout;
  pending?: AbortController;
  renew: boolean;
};

// Telegram expires typing within five seconds and clears it on a new message.
const interval = 4000;

export class Typing {
  private active = new Map<string, Activity>();
  private retryAt = new Map<string, number>();

  constructor(
    private outbox: Outbox,
    private bot: Bot,
    private signal: AbortSignal,
  ) {}

  close() {
    for (const id of this.active.keys()) this.stop(id);
  }

  private stop(id: string) {
    const activity = this.active.get(id);
    if (!activity) return;
    this.active.delete(id);
    clearTimeout(activity.timer);
    activity.pending?.abort();
  }

  update(id: string, renew = false) {
    const { routes } = this.outbox;
    const row = routes.active(id);
    const route = routes.route(id);
    if (
      this.signal.aborted ||
      !route ||
      route.botId !== this.bot.botId ||
      !row ||
      (row.state !== "preparing" && row.state !== "running") ||
      row.recoverBy ||
      row.deadline <= routes.bots.now() ||
      !routes.allowed(id, row.requestId)
    ) {
      this.stop(id);
      return;
    }
    let activity = this.active.get(id);
    if (activity?.turnId !== row.turnId) {
      this.stop(id);
      activity = { turnId: row.turnId, renew: false };
      this.active.set(id, activity);
    } else if (!renew) return;
    if (activity.pending) {
      activity.renew = true;
      return;
    }
    clearTimeout(activity.timer);
    const remaining = (this.retryAt.get(id) ?? 0) - routes.bots.now();
    if (remaining > 0) {
      this.schedule(id, activity, remaining);
      return;
    }
    this.retryAt.delete(id);
    void this.send(route, activity);
  }

  private schedule(id: string, activity: Activity, ms: number) {
    activity.timer = setTimeout(
      () => {
        if (this.active.get(id) === activity) this.update(id, true);
      },
      Math.min(Math.max(0, ms), 2 ** 31 - 1),
    );
    activity.timer.unref();
  }

  private async send(route: Route, activity: Activity) {
    const { bots } = this.outbox.routes;
    const { conversationId: id, botId } = route;
    const pending = new AbortController();
    activity.pending = pending;
    activity.renew = false;
    const started = bots.now();
    try {
      await bots.api.call(
        bots.token(botId),
        "sendChatAction",
        { ...destination(route), action: "typing" },
        pending.signal,
      );
    } catch (error) {
      if (pending.signal.aborted) return;
      if (error instanceof TelegramFailure && error.code === 429) {
        const now = bots.now();
        for (const [key, until] of this.retryAt) if (until <= now) this.retryAt.delete(key);
        this.retryAt.set(id, now + Math.max(1, error.retryAfter) * 1000);
      }
      this.outbox.rejectCredential(this.bot, this.signal, error);
    }
    if (this.active.get(id) !== activity) return;
    activity.pending = undefined;
    const due = Math.max(this.retryAt.get(id) ?? 0, activity.renew ? 0 : started + interval);
    this.schedule(id, activity, due - bots.now());
  }
}
