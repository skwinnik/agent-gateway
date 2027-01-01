import { randomBytes, randomUUID, createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { HistoryError } from "../history";
import { directoryDiscovery, type Discovery, type DirectoryRequest } from "../resources";
import { saveEntry, type DirectoryEntry } from "./directory";
import { hasEnabledConnection, type Bot, type Connection, type Settings } from "./policy";
import type { Bots } from "./bots";
import type { Incoming } from "./normalize";
const digest = (code: string) => createHash("sha256").update(code).digest("hex");
function invalid(): never {
  throw new HistoryError("telegram_discovery_invalid");
}
export class Discoveries {
  private attempts = new Map<string, { until: number; count: number }>();
  constructor(private bots: Bots) {}
  private refreshIdle(b: Bot) {
    if (!hasEnabledConnection(b) && this.bots.managers.entry(b.botId).status !== "ready")
      this.bots.changed?.(b.botId);
  }
  start(
    botId: string,
    { agentId, kind, revision }: Pick<Discovery, "agentId" | "kind" | "revision">,
  ) {
    this.bots.history.agent(agentId);
    const b = this.bots.get(botId, revision);
    if (!b.connections.some((c) => c.agentId === agentId))
      throw new HistoryError("telegram_connection_not_found");
    const { id, command } = this.issue(b, kind, agentId, null);
    return { ...this.get(agentId, botId, id), command };
  }
  private issue(b: Bot, kind: Discovery["kind"], agentId: string | null, chatId: string | null) {
    const { botId, revision } = b,
      now = this.bots.now();
    const total = this.bots.db
      .prepare(`SELECT
      (SELECT count(*) FROM telegramDiscoveries WHERE botId=? AND expires>?) +
      (SELECT count(*) FROM telegramDirectoryDiscoveries WHERE botId=? AND expires>?) AS n`)
      .get(botId, now, botId, now);
    if (Number(total?.n) >= 20) invalid();
    const id = randomUUID(),
      code = randomBytes(18).toString("base64url");
    const table = agentId ? "telegramDiscoveries" : "telegramDirectoryDiscoveries";
    this.bots.db
      .prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?,NULL,'waiting',?)`)
      .run(id, botId, revision, kind, digest(code), now + 300000, agentId ?? chatId);
    this.refreshIdle(b);
    return {
      id,
      command: "/connect" + (kind === "user" ? "" : "@" + b.identity.usernames[0]) + " " + code,
    };
  }
  startDirectory(botId: string, request: DirectoryRequest) {
    const b = this.bots.get(botId, request.revision);
    const { id, command } = this.issue(
      b,
      request.kind,
      null,
      request.kind === "topic" ? (request.chatId ?? null) : null,
    );
    return { ...this.getDirectory(botId, id), command };
  }
  getDirectory(botId: string, id: string) {
    this.bots.get(botId);
    const row = this.bots.db
      .prepare(
        "SELECT id,botId,kind,revision,expires,state,chatId,candidate FROM telegramDirectoryDiscoveries WHERE botId=? AND id=?",
      )
      .get(botId, id);
    if (!row) invalid();
    if (
      Number(row.expires) <= this.bots.now() &&
      (row.state === "matched" || row.state === "waiting")
    )
      row.state = "expired";
    return directoryDiscovery.parse({
      ...row,
      candidate: row.state === "matched" ? JSON.parse(String(row.candidate)) : null,
    });
  }
  cancelDirectory(botId: string, id: string) {
    const d = this.getDirectory(botId, id);
    if (d.state !== "waiting" && d.state !== "matched") invalid();
    this.bots.db
      .prepare(
        "UPDATE telegramDirectoryDiscoveries SET state='cancelled',digest=NULL,candidate=NULL WHERE id=?",
      )
      .run(id);
    this.refreshIdle(this.bots.get(botId));
  }
  confirmDirectory(botId: string, id: string, revision: number) {
    return this.bots.history.transaction(() => {
      const d = this.getDirectory(botId, id),
        c = d.candidate;
      if (
        d.revision !== revision ||
        this.bots.get(botId).revision !== revision ||
        d.state !== "matched" ||
        !c ||
        d.kind !== c.kind ||
        (d.chatId !== null && (c.kind !== "topic" || d.chatId !== c.chatId))
      )
        invalid();
      const saved = saveEntry(this.bots.db, c);
      this.bots.db
        .prepare(
          "UPDATE telegramDirectoryDiscoveries SET state='consumed',candidate=NULL WHERE id=?",
        )
        .run(id);
      return saved;
    });
  }
  waiting(botId: string) {
    const now = this.bots.now();
    return !!this.bots.db
      .prepare(`
      SELECT 1 FROM telegramDiscoveries JOIN agents USING(agentId)
      WHERE deletedAt IS NULL AND botId=? AND state='waiting' AND expires>?
      UNION ALL SELECT 1 FROM telegramDirectoryDiscoveries
      WHERE botId=? AND state='waiting' AND expires>? LIMIT 1`)
      .get(botId, now, botId, now);
  }
  get(agentId: string, botId: string, id: string): Discovery {
    this.bots.history.agent(agentId);
    this.bots.get(botId);
    const row = this.bots.db
      .prepare(
        "SELECT id,botId,agentId,kind,revision,expires,state,candidate FROM telegramDiscoveries WHERE agentId=? AND botId=? AND id=?",
      )
      .get(agentId, botId, id);
    if (!row) invalid();
    if (
      Number(row.expires) <= this.bots.now() &&
      ["matched", "waiting"].includes(String(row.state))
    )
      row.state = "expired";
    return {
      ...row,
      candidate: row.candidate ? JSON.parse(String(row.candidate)) : null,
    } as Discovery;
  }
  cancel(agentId: string, botId: string, id: string) {
    const d = this.get(agentId, botId, id);
    if (!["matched", "waiting"].includes(d.state)) invalid();
    this.bots.db
      .prepare("UPDATE telegramDiscoveries SET state='cancelled',digest=NULL WHERE id=?")
      .run(id);
    this.refreshIdle(this.bots.get(botId));
  }
  observe(b: Bot, m: Incoming) {
    if (m.command !== "connect" || !m.argument) return;
    const key = b.botId + "/" + m.senderId,
      now = this.bots.now();
    if (this.attempts.size > 4096) this.attempts.clear();
    let limit = this.attempts.get(key);
    if (!limit || limit.until <= now)
      this.attempts.set(key, (limit = { until: now + 60000, count: 0 }));
    if (++limit.count > 10) return;
    const hash = digest(m.argument);
    const row = this.bots.db
      .prepare(`
      SELECT id,kind,NULL AS chatId,0 AS directory FROM telegramDiscoveries JOIN agents USING(agentId)
      WHERE deletedAt IS NULL AND botId=? AND revision=? AND digest=? AND expires>? AND state='waiting'
      UNION ALL
      SELECT id,kind,chatId,1 AS directory FROM telegramDirectoryDiscoveries
      WHERE botId=? AND revision=? AND digest=? AND expires>? AND state='waiting'`)
      .get(b.botId, b.revision, hash, now, b.botId, b.revision, hash, now);
    if (
      !row ||
      m.private !== (row.kind === "user") ||
      (row.kind === "topic" && m.topicId === "root")
    )
      return;
    if (row.directory) {
      if (row.chatId !== null && row.chatId !== m.chatId) return;
      const candidate: DirectoryEntry = m.private
        ? { kind: "user", userId: m.senderId, name: m.sender === m.senderId ? null : m.sender }
        : row.kind === "group"
          ? { kind: "group", chatId: m.chatId, name: m.chatName ?? null }
          : {
              kind: "topic",
              chatId: m.chatId,
              groupName: m.chatName ?? null,
              topicId: m.topicId,
              name: m.topicId === "general" ? "General" : (m.topicName ?? null),
            };
      this.bots.db
        .prepare(
          "UPDATE telegramDirectoryDiscoveries SET candidate=?,state='matched',digest=NULL WHERE id=?",
        )
        .run(JSON.stringify(candidate), row.id);
      return;
    }
    const value = m.private
      ? { id: m.senderId, name: m.sender }
      : {
          id: m.chatId,
          name: m.chatName,
          ...(row.kind === "topic" && { topicId: m.topicId, topicName: m.topicName }),
        };
    this.bots.db
      .prepare("UPDATE telegramDiscoveries SET candidate=?,state='matched',digest=NULL WHERE id=?")
      .run(JSON.stringify(value), row.id);
  }
  confirm(old: Bot, { agentId, settings: s }: Connection, id: string) {
    const d = this.get(agentId, old.botId, id),
      c = d.candidate;
    if (d.revision !== old.revision || d.state !== "matched" || !c) invalid();
    const prior = old.connections.find((c) => c.agentId === agentId)?.settings;
    if (!prior) invalid();
    if (d.kind === "user") {
      if (
        !s.private.users.includes(c.id) ||
        !isDeepStrictEqual(
          { ...s, private: { ...s.private, users: prior.private.users } },
          prior,
        ) ||
        !isDeepStrictEqual(
          s.private.users.filter((u) => u !== c.id),
          prior.private.users.filter((u) => u !== c.id),
        )
      )
        invalid();
    } else {
      const others = (v: Settings) => ({ ...v, groups: v.groups.filter((g) => g.chatId !== c.id) });
      const group = s.groups.find((g) => g.chatId === c.id);
      if (!group || !isDeepStrictEqual(others(prior), others(s))) invalid();
      const before = prior.groups.find((g) => g.chatId === c.id);
      if (d.kind === "group" && !isDeepStrictEqual(group.topics, before?.topics ?? [])) invalid();
      if (d.kind === "topic") {
        const rest = group.topics.filter((t) => t.topicId !== c.topicId);
        if (
          rest.length === group.topics.length ||
          (!before && (group.topicScope !== "selected" || rest.length)) ||
          (before &&
            !isDeepStrictEqual(
              { ...group, topics: rest },
              { ...before, topics: before.topics.filter((t) => t.topicId !== c.topicId) },
            ))
        )
          invalid();
      }
    }
    this.bots.db.prepare("UPDATE telegramDiscoveries SET state='consumed' WHERE id=?").run(id);
  }
}
