import type { Bots } from "./bots";
import { HistoryError } from "../history";
import type { BotManagement } from "../resources";

export class Managers {
  onReady?: (id: string) => void;
  private changing = new Set<string>();
  private readers = new Map<string, string | null>();
  constructor(private bots: Bots) {}
  private get db() {
    return this.bots.db;
  }
  private role(id: string) {
    return this.db
      .prepare("SELECT enabled,diagnostic FROM telegramManagers WHERE botId=?")
      .get(id) as { enabled: number; diagnostic: string | null } | undefined;
  }
  listening(id: string) {
    const role = this.role(id);
    return !!role?.enabled && !role.diagnostic;
  }
  reset(id: string) {
    this.readers.delete(id);
  }
  health(id: string, diagnostic: string | null) {
    this.readers.set(id, diagnostic);
    if (!diagnostic && !this.changing.has(id)) this.onReady?.(id);
  }
  ready(id: string, revision: number) {
    const b = this.bots.get(id, revision);
    if (this.entry(id).status !== "ready") throw new HistoryError("telegram_manager_unavailable");
    return b;
  }
  async verify(id: string, revision: number) {
    const b = this.ready(id, revision);
    const token = this.bots.token(id);
    try {
      const identity = await this.bots.api.manager(token, b.identity.id);
      this.ready(id, revision);
      return { token, identity };
    } catch (error) {
      this.bots.get(id, revision);
      if (error instanceof HistoryError && error.code === "telegram_manager_unavailable")
        this.health(id, error.message);
      throw error;
    }
  }
  entry(botId: string): BotManagement {
    const { revision } = this.bots.get(botId);
    const role = this.role(botId),
      managerMode = !!role?.enabled;
    const diagnostic = role?.diagnostic ?? (managerMode ? this.readers.get(botId) : null) ?? null;
    const link = this.db.prepare("SELECT * FROM telegramManagedBots WHERE botId=?").get(botId);
    return {
      botId,
      revision,
      managerMode,
      diagnostic,
      status: diagnostic
        ? "error"
        : !managerMode
          ? "off"
          : this.readers.has(botId) && !this.changing.has(botId)
            ? "ready"
            : "connecting",
      requestIds: this.db
        .prepare(
          "SELECT requestId FROM telegramManagedRequests WHERE botId=? AND revision=? AND expires>? AND state IN ('waiting','matched')",
        )
        .all(botId, revision, this.bots.now())
        .map((row) => String(row.requestId)),
      managedBy: link
        ? {
            managerBotId: String(link.managerBotId),
            reportedUserId: String(link.reportedUserId),
            userChanged: !!link.userChanged,
          }
        : null,
    };
  }
  async mode(id: string, revision: number, enabled: boolean) {
    const { bots } = this,
      before = bots.get(id, revision),
      generation = bots.row(id).generation;
    if (this.changing.has(id)) throw new HistoryError("telegram_bot_changed");
    const prior = this.entry(id);
    this.changing.add(id);
    const current = () => {
      const b = bots.get(id, revision);
      if (bots.row(id).generation !== generation) throw new HistoryError("telegram_bot_changed");
      return b;
    };
    try {
      const identity = await bots.api.manager(bots.token(id), before.identity.id, {
        enabled,
        beforeWrite: current,
      });
      bots.history.transaction(() => {
        const old = current();
        if (!!this.role(id)?.enabled !== enabled) {
          const next = { ...old, revision: revision + 1, identity };
          bots.invalidateRequests(id);
          this.db
            .prepare("UPDATE telegramBots SET data=? WHERE botId=?")
            .run(JSON.stringify(next), id);
          bots.reconcile?.(old, next);
        }
        this.db
          .prepare("INSERT OR REPLACE INTO telegramManagers VALUES(?,?,NULL)")
          .run(id, Number(enabled));
      });
    } catch (error) {
      if (
        error instanceof HistoryError &&
        !["telegram_bot_changed", "telegram_bot_not_found"].includes(error.code)
      ) {
        current();
        this.db
          .prepare(
            "INSERT INTO telegramManagers VALUES(?,0,?) ON CONFLICT(botId) DO UPDATE SET diagnostic=excluded.diagnostic",
          )
          .run(id, error.message);
        this.reset(id);
        bots.changed?.(id);
      }
      throw error;
    } finally {
      this.changing.delete(id);
    }
    if (prior.managerMode !== enabled || prior.status === "error") {
      this.reset(id);
      bots.changed?.(id);
    }
    const currentEntry = this.entry(id);
    if (currentEntry.status === "ready") this.onReady?.(id);
    return currentEntry;
  }
}
