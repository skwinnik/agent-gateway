import {
  type ConnectionEdit,
  type BotEdit,
  type BotAccount,
  type ConnectionRecord,
  type AssignmentSummary,
} from "../resources";
import { Discoveries } from "./discovery";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { HistoryError, type History } from "../history";
import {
  assignments,
  claims,
  scopeKey,
  bot,
  type Connection,
  type Move,
  newConnection,
  type Bot,
} from "./policy";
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
  policyVersion: number;
  activations: string;
};
export function account({ connections, ...fields }: Bot): BotAccount {
  return { ...fields, connectedAgentIds: connections.map((c) => c.agentId) };
}
function records({ botId, revision, connections }: Bot, agentId: string): ConnectionRecord[] {
  return connections.filter((c) => c.agentId === agentId).map((c) => ({ ...c, botId, revision }));
}
function transfer(prior: Connection[], next: Connection, moves: Move[]) {
  const claimed = new Set(claims(next).map(scopeKey));
  const owners = new Map(prior.flatMap((c) => claims(c).map((a) => [scopeKey(a), c] as const)));
  for (const { fromAgentId, ...scope } of moves) {
    const key = scopeKey(scope);
    const source = owners.get(key);
    if (!source || next.agentId === fromAgentId || !claimed.delete(key))
      throw new HistoryError("invalid_request");
    if (source.agentId !== fromAgentId)
      throw new HistoryError("telegram_assignment_conflict", {
        ...scope,
        ownerId: source.agentId,
        agentId: next.agentId,
      });
    if (scope.kind === "private") {
      const rule = source.settings.private;
      rule.users = rule.users.filter((user) => user !== scope.userId);
    } else {
      const group = source.settings.groups.find((g) => g.chatId === scope.chatId)!;
      if (scope.kind === "all") group.topicScope = "selected";
      else group.topics = group.topics.filter((t) => t.topicId !== scope.topicId);
    }
  }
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
  listConnections(agentId: string) {
    this.history.agent(agentId);
    return this.list().flatMap((b) => records(b, agentId));
  }
  connection(agentId: string, botId: string) {
    const [pair] = records(this.get(botId), agentId);
    if (!pair) throw new HistoryError("telegram_connection_not_found");
    return pair;
  }
  summary(botId: string): AssignmentSummary {
    const { connections, revision } = this.get(botId);
    return { botId, revision, assignments: connections.flatMap(claims) };
  }
  activated(row: RecordRow, agentId: string) {
    const times: Record<string, number> = JSON.parse(row.activations);
    return Math.max(row.activated ?? 0, times[agentId] ?? 0);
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
  async create(token: string) {
    const identity = await this.api.verify(token);
    return this.history.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM telegramBots WHERE account=?").get(identity.id))
        throw new HistoryError("telegram_bot_exists");
      const botId = randomUUID();
      const b: Bot = {
        botId,
        identity,
        connections: [],
        enabled: false,
        revision: 1,
        status: "disabled",
        diagnostic: null,
      };
      this.db
        .prepare(
          "INSERT INTO telegramBots(botId,account,data,secret,generation,policyVersion) VALUES(?,?,?,?,1,2)",
        )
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
    const prior = this.get(id, edit.revision);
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
        identity: identity ?? old.identity,
        status: diagnostic ? "error" : enabled ? "connecting" : "disabled",
        diagnostic,
      };
      this.cancelDiscoveries(id);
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
  private cancelDiscoveries(id: string) {
    this.db
      .prepare(
        "UPDATE telegramDiscoveries SET state='cancelled',digest=NULL WHERE botId=? AND state IN ('waiting','matched')",
      )
      .run(id);
  }
  connect(agentId: string, botId: string, revision: number) {
    return this.write(agentId, botId, revision, "connect");
  }
  disconnect(agentId: string, botId: string, revision: number) {
    return this.write(agentId, botId, revision, "disconnect");
  }
  update(agentId: string, botId: string, edit: ConnectionEdit) {
    return this.write(agentId, botId, edit.revision, edit);
  }
  private write(
    agentId: string,
    id: string,
    revision: number,
    edit: "connect" | "disconnect" | ConnectionEdit,
  ) {
    const result = this.history.transaction(() => {
      const old = this.get(id);
      const discoveryId = typeof edit === "object" ? edit.discoveryId : undefined;
      if (
        typeof edit === "object" &&
        discoveryId &&
        (old.revision !== revision || edit.enabled !== undefined || !edit.settings || edit.moves)
      )
        throw new HistoryError("telegram_discovery_invalid");
      if (old.revision !== revision) throw new HistoryError("telegram_bot_changed");
      const next = structuredClone(old);
      next.revision++;
      const prior = next.connections.find((c) => c.agentId === agentId);
      const times: Record<string, number> = JSON.parse(this.row(id).activations);
      if (edit === "connect") {
        if (!this.history.agent(agentId).available) throw new HistoryError("agent_unavailable");
        if (prior) throw new HistoryError("telegram_connection_exists");
        next.connections.push(newConnection(agentId));
      } else {
        if (!prior) throw new HistoryError("telegram_connection_not_found");
        if (edit === "disconnect") {
          next.connections = next.connections.filter((c) => c !== prior);
          delete times[agentId];
        } else {
          if (edit.enabled !== false || edit.settings) this.history.agent(agentId);
          if (edit.enabled && !prior.enabled) times[agentId] = this.now();
          if (edit.enabled === false) delete times[agentId];
          const target = {
            agentId,
            enabled: edit.enabled ?? prior.enabled,
            settings: edit.settings ?? prior.settings,
          };
          if (edit.moves) transfer(next.connections, target, edit.moves);
          Object.assign(prior, target);
          if (discoveryId) this.discovery.confirm(old, target, discoveryId);
          // Validate the receiver last so a collision always names the saved owner.
          const [conflict] = assignments([
            ...next.connections.filter((c) => c !== prior),
            target,
          ]).conflicts;
          if (conflict) throw new HistoryError("telegram_assignment_conflict", conflict);
        }
      }
      this.cancelDiscoveries(id);
      this.db
        .prepare("UPDATE telegramBots SET data=?,activations=? WHERE botId=?")
        .run(JSON.stringify(next), JSON.stringify(times), id);
      this.reconcile?.(old, next);
      return next;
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
