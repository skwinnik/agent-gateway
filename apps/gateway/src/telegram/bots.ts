import {
  type ConnectionEdit,
  type BotEdit,
  type BotAccount,
  type ConnectionRecord,
  type AssignmentSummary,
} from "../resources";
import { Discoveries } from "./discovery";
import { Managers } from "./managers";
import { ManagedRequests } from "./managed-requests";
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
  hasEnabledConnection,
  newConnection,
  type Bot,
} from "./policy";
import { TelegramApi, TelegramFailure, Vault } from "./api";

type RecordRow = {
  botId: string;
  account: string;
  data: string;
  secret: string;
  generation: number;
  offset: number | null;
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
  readonly managers = new Managers(this);
  readonly requests = new ManagedRequests(this);
  readonly discovery = new Discoveries(this);
  readonly vault: Vault;
  api = new TelegramApi();
  changed?: (id: string, synchronizedGeneration?: number) => void;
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
    return times[agentId] ?? 0;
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
    return this.history.transaction(() => this.insert(token, identity));
  }
  insert(token: string, identity: Bot["identity"]) {
    if (this.db.prepare("SELECT 1 FROM telegramBots WHERE account=?").get(identity.id))
      throw new HistoryError("telegram_bot_exists");
    const botId = randomUUID();
    const b: Bot = {
      botId,
      identity,
      connections: [],
      revision: 1,
      status: "idle",
      diagnostic: null,
    };
    this.db
      .prepare(
        "INSERT INTO telegramBots(botId,account,data,secret,generation,policyVersion) VALUES(?,?,?,?,1,3)",
      )
      .run(
        botId,
        identity.id,
        JSON.stringify(b),
        this.vault.seal(token, [botId, identity.id, 1].join("/")),
      );
    return b;
  }
  private credentials = new Map<string, Promise<Bot>>();
  private synchronizing = new Map<
    string,
    { generation: number; revision: number; signal: AbortSignal; result: Promise<Bot> }
  >();
  private async exclusive(id: string, revision: number, write: () => Promise<Bot>) {
    this.get(id, revision);
    if (this.credentials.has(id)) throw new HistoryError("telegram_bot_changed");
    const pending = write();
    this.credentials.set(id, pending);
    try {
      return await pending;
    } finally {
      this.credentials.delete(id);
    }
  }
  edit(id: string, edit: BotEdit) {
    return this.exclusive(id, edit.revision, () => {
      const unlinked = () => {
        if (this.managers.entry(id).managedBy) throw new HistoryError("telegram_bot_managed");
      };
      unlinked();
      return this.replace(id, edit, unlinked);
    });
  }
  rotateToken(id: string, revision: number, managerRevision: number) {
    return this.exclusive(id, revision, async () => {
      const { managedBy } = this.managers.entry(id);
      if (!managedBy) throw new HistoryError("telegram_manager_unavailable");
      const { managerBotId } = managedBy;
      const check = () => {
        const child = this.get(id, revision);
        const entry = this.managers.entry(id);
        if (entry.managedBy?.managerBotId !== managerBotId)
          throw new HistoryError("telegram_manager_unavailable");
        this.managers.ready(managerBotId, managerRevision);
        return child.identity.id;
      };
      const account = check();
      const manager = await this.managers.verify(managerBotId, managerRevision);
      const previous = this.token(id);
      const operation = randomUUID();
      // Commit before the only revoking call. Even a process exit must leave evidence.
      this.history.transaction(() => {
        check();
        if (
          !this.db
            .prepare("INSERT OR IGNORE INTO telegramRotations VALUES(?,?,?,?,?)")
            .run(id, operation, revision, managerBotId, managerRevision).changes
        )
          throw new HistoryError("telegram_bot_changed");
      });
      try {
        const token = await this.api.call(manager.token, "replaceManagedBotToken", {
          user_id: Number(account),
        });
        if (typeof token !== "string" || token === previous)
          throw new HistoryError("telegram_unavailable");
        return await this.replace(id, { revision, token }, () => {
          check();
          if (
            !this.db
              .prepare("DELETE FROM telegramRotations WHERE botId=? AND operationId=?")
              .run(id, operation).changes
          )
            throw new HistoryError("telegram_bot_changed");
        });
      } catch (error) {
        if (
          error instanceof TelegramFailure &&
          [400, 401, 403, 404, 409, 429].includes(error.code)
        ) {
          this.db.prepare("DELETE FROM telegramRotations WHERE operationId=?").run(operation);
          throw new HistoryError(
            error.code === 429 ? "telegram_unavailable" : "telegram_manager_unavailable",
          );
        }
        try {
          this.history.transaction(() => this.retireRotation(operation));
        } catch {
          // A failed transaction leaves the marker in place to fence duplicate submissions.
        }
        throw new HistoryError("telegram_rotation_uncertain");
      }
    });
  }
  synchronize(b: Bot, generation: number, signal: AbortSignal) {
    const { botId: id, revision } = b;
    const active = this.synchronizing.get(id);
    if (
      active &&
      active.generation === generation &&
      active.revision === revision &&
      !active.signal.aborted
    )
      return active.result;
    const result = this.fetchCurrent(b, generation, signal).finally(() => {
      if (this.synchronizing.get(id)?.result === result) this.synchronizing.delete(id);
    });
    this.synchronizing.set(id, { generation, revision, signal, result });
    return result;
  }
  private async fetchCurrent(
    { botId: id, revision }: Bot,
    generation: number,
    signal: AbortSignal,
  ) {
    // An explicit rotation takes priority, even when it started after the lookup.
    const pending = this.credentials.get(id);
    if (pending) await pending.catch(() => undefined);
    signal.throwIfAborted();
    const { managedBy } = this.managers.entry(id);
    if (!managedBy) throw new HistoryError("telegram_manager_unavailable");
    const manager = this.managers.entry(managedBy.managerBotId);
    const check = () => {
      signal.throwIfAborted();
      const bot = this.get(id, revision);
      if (
        this.credentials.has(id) ||
        this.row(id).generation !== generation ||
        this.managers.entry(id).managedBy?.managerBotId !== manager.botId ||
        !(hasEnabledConnection(bot) || this.managers.listening(id) || this.discovery.waiting(id))
      )
        throw new HistoryError("telegram_bot_changed");
      this.managers.ready(manager.botId, manager.revision);
      return bot.identity.id;
    };
    const account = check();
    const token = await this.api.managedToken(this.token(manager.botId), account, signal);
    check();
    if (token === this.token(id)) throw new HistoryError("invalid_bot_token");
    return this.replace(id, { revision, token }, check, signal);
  }
  // Called inside the startup transaction before writers and readers start.
  reconcileRotations() {
    for (const { operationId } of this.db
      .prepare("SELECT operationId FROM telegramRotations")
      .all())
      this.retireRotation(String(operationId));
  }
  private retireRotation(operation: string) {
    const attempt = this.db
      .prepare("DELETE FROM telegramRotations WHERE operationId=? RETURNING botId,revision")
      .get(operation);
    if (!attempt) return;
    const id = String(attempt.botId);
    const old = this.get(id);
    if (old.revision !== attempt.revision) return;
    const next = { ...old, revision: old.revision + 1 };
    this.invalidateRequests(id);
    this.db.prepare("UPDATE telegramBots SET data=? WHERE botId=?").run(JSON.stringify(next), id);
    this.reconcile?.(old, next);
    this.history.afterCommit(() => this.changed?.(id));
  }
  private async replace(id: string, edit: BotEdit, check: () => void, signal?: AbortSignal) {
    const identity = await this.api.verify(edit.token, signal);
    signal?.throwIfAborted();
    const result = this.history.transaction(() => {
      check();
      const old = this.get(id, edit.revision);
      if (identity.id !== old.identity.id) throw new HistoryError("telegram_identity_mismatch");
      const row = this.row(id),
        generation = row.generation + 1;
      const b: Bot = {
        ...old,
        revision: old.revision + 1,
        identity,
        status: hasEnabledConnection(old) ? "connecting" : "idle",
        diagnostic: null,
      };
      this.invalidateRequests(id);
      const secret = this.vault.seal(edit.token, [id, row.account, generation].join("/"));
      this.db
        .prepare("UPDATE telegramBots SET data=?,generation=?,secret=? WHERE botId=?")
        .run(JSON.stringify(b), generation, secret, id);
      this.reconcile?.(old, b);
      return b;
    });
    this.changed?.(id, signal ? this.row(id).generation : undefined);
    return result;
  }
  invalidateRequests(id: string) {
    this.requests.expire();
    this.db
      .prepare(
        "UPDATE telegramManagedRequests SET state='invalidated',candidate=NULL WHERE botId=? AND state IN ('waiting','matched')",
      )
      .run(id);
    this.db
      .prepare(
        "UPDATE telegramDirectoryDiscoveries SET state='cancelled',digest=NULL,candidate=NULL WHERE botId=? AND state IN ('waiting','matched')",
      )
      .run(id);
    this.db
      .prepare(
        "UPDATE telegramDiscoveries SET state='cancelled',digest=NULL WHERE botId=? AND state IN ('waiting','matched')",
      )
      .run(id);
  }
  connect(agentId: string, botId: string, revision: number) {
    return this.write(agentId, botId, revision, "connect");
  }
  reportUser(id: string, manager: string, user: string) {
    this.history.transaction(() => {
      if (
        !this.db
          .prepare(`UPDATE telegramManagedBots SET reportedUserId=?,userChanged=1
        WHERE botId=? AND managerBotId=? AND reportedUserId!=?`)
          .run(user, id, manager, user).changes
      )
        return;
      const old = this.get(id);
      const next: Bot = {
        ...old,
        revision: old.revision + 1,
        status: "idle",
        diagnostic: null,
        connections: old.connections.map((c) => ({ ...c, enabled: false })),
      };
      this.invalidateRequests(id);
      this.db
        .prepare("UPDATE telegramBots SET data=?,activations='{}' WHERE botId=?")
        .run(JSON.stringify(next), id);
      this.reconcile?.(old, next);
      this.history.afterCommit(() => this.changed?.(id));
    });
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
          if (edit.enabled && !prior.enabled) {
            times[agentId] = this.now();
            this.db.prepare("UPDATE telegramManagedBots SET userChanged=0 WHERE botId=?").run(id);
          }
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
      next.status = hasEnabledConnection(next) ? "connecting" : "idle";
      next.diagnostic = null;
      this.invalidateRequests(id);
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
      this.db.prepare("DELETE FROM telegramDirectoryDiscoveries WHERE botId=?").run(id);
      this.reconcile?.(old);
    });
    this.managers.reset(id);
    this.changed?.(id);
  }
}
