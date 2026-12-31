import type { BotEdit } from "../resources";
import { Discoveries } from "./discovery";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { HistoryError, type History } from "../history";
import { bot, defaults, type Bot, type Settings } from "./policy";
import { TelegramApi, Vault } from "./api";

type RecordRow = {
  botId: string;
  account: string;
  data: string;
  secret: string;
  generation: number;
  offset: number | null;
  activated: number | null;
  lastUpdate: number | null;
};
function targets(s: Settings) {
  const map = new Map([["default", s.agentId]]);
  for (const g of s.groups) {
    if (g.agentId) map.set(g.chatId, g.agentId);
    for (const t of g.topics) if (t.agentId) map.set(g.chatId + "/" + t.topicId, t.agentId);
  }
  return map;
}
export class Bots {
  readonly discovery = new Discoveries(this);
  readonly vault: Vault;
  api = new TelegramApi();
  changed?: (id: string) => void;
  reconcile?: (old: Bot, next?: Bot) => void;
  constructor(
    readonly db: DatabaseSync,
    readonly history: History,
    readonly now: () => number,
    keyPath: string,
  ) {
    this.vault = new Vault(keyPath);
  }
  row(id: string) {
    const row = this.db.prepare("SELECT * FROM telegramBots WHERE botId=?").get(id) as
      | RecordRow
      | undefined;
    if (!row) throw new HistoryError("telegram_bot_not_found");
    return row;
  }
  get(id: string, revision?: number) {
    const b = bot.parse(JSON.parse(this.row(id).data));
    if (revision !== undefined && revision !== b.revision)
      throw new HistoryError("telegram_bot_changed");
    return b;
  }
  list() {
    return this.db
      .prepare("SELECT data FROM telegramBots ORDER BY rowid")
      .all()
      .map((row) => bot.parse(JSON.parse(String(row.data))));
  }
  token(id: string) {
    const row = this.row(id);
    return this.vault.open(row.secret, [id, row.account, row.generation].join("/"));
  }
  health(b: Bot, status: Bot["status"], diagnostic: string | null, identity = b.identity) {
    const current = this.get(b.botId, b.revision);
    this.db
      .prepare("UPDATE telegramBots SET data=? WHERE botId=?")
      .run(JSON.stringify({ ...current, status, diagnostic, identity }), b.botId);
  }
  private validate(s: Settings, prior?: Settings) {
    const before = prior && targets(prior);
    for (const [scope, id] of targets(s))
      if (before?.get(scope) !== id && !this.history.agent(id).available)
        throw new HistoryError("agent_unavailable");
  }
  async create(token: string, agentId: string) {
    const identity = await this.api.verify(token);
    return this.history.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM telegramBots WHERE account=?").get(identity.id))
        throw new HistoryError("telegram_bot_exists");
      const botId = randomUUID();
      const b: Bot = {
        botId,
        identity,
        settings: defaults(agentId),
        enabled: false,
        revision: 1,
        status: "disabled",
        diagnostic: null,
      };
      this.validate(b.settings);
      this.db
        .prepare("INSERT INTO telegramBots(botId,account,data,secret,generation) VALUES(?,?,?,?,1)")
        .run(
          botId,
          identity.id,
          JSON.stringify(b),
          this.vault.seal(token, [botId, identity.id, 1].join("/")),
        );
      return b;
    });
  }
  async edit(id: string, edit: BotEdit) {
    const prior = this.get(id);
    if (edit.discoveryId && prior.revision !== edit.revision)
      throw new HistoryError("telegram_discovery_invalid");
    this.get(id, edit.revision);
    const identity =
      edit.token !== undefined || (edit.enabled && !prior.enabled)
        ? await this.api.verify(edit.token ?? this.token(id))
        : undefined;
    return this.commit(id, edit, identity);
  }
  disableForMissingKey(b: Bot, diagnostic: string) {
    this.commit(b.botId, { revision: b.revision, enabled: false }, undefined, diagnostic);
  }
  private commit(
    id: string,
    edit: BotEdit,
    identity?: Bot["identity"],
    diagnostic: string | null = null,
  ) {
    const result = this.history.transaction(() => {
      const old = this.get(id, edit.revision);
      if (identity && identity.id !== old.identity.id)
        throw new HistoryError("telegram_identity_mismatch");
      const row = this.row(id),
        generation = row.generation + Number(edit.token !== undefined);
      const enabled = edit.enabled ?? old.enabled;
      const b: Bot = {
        ...old,
        revision: old.revision + 1,
        enabled,
        settings: edit.settings ?? old.settings,
        identity: identity ?? old.identity,
        status: diagnostic ? "error" : enabled ? "connecting" : "disabled",
        diagnostic,
      };
      if (edit.discoveryId) this.discovery.confirm(old, b.settings, edit.discoveryId);
      this.validate(b.settings, old.settings);
      this.db
        .prepare(
          "UPDATE telegramDiscoveries SET state='cancelled',digest=NULL WHERE botId=? AND state IN ('waiting','matched')",
        )
        .run(id);
      const secret =
        edit.token === undefined
          ? row.secret
          : this.vault.seal(edit.token, [id, row.account, generation].join("/"));
      this.db
        .prepare("UPDATE telegramBots SET data=?,generation=?,secret=?,activated=? WHERE botId=?")
        .run(
          JSON.stringify(b),
          generation,
          secret,
          enabled ? (old.enabled ? row.activated : this.now()) : null,
          id,
        );
      this.reconcile?.(old, b);
      return b;
    });
    this.changed?.(id);
    return result;
  }
  remove(id: string) {
    this.history.transaction(() => {
      const old = this.get(id);
      this.db.prepare("DELETE FROM telegramBots WHERE botId=?").run(id);
      this.db.prepare("DELETE FROM telegramDiscoveries WHERE botId=?").run(id);
      this.reconcile?.(old);
    });
    this.changed?.(id);
  }
}
