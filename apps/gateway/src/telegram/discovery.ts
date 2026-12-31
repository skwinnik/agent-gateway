import { randomBytes, randomUUID, createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { HistoryError } from "../history";
import type { Discovery } from "../resources";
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
  start(
    botId: string,
    { agentId, kind, revision }: Pick<Discovery, "agentId" | "kind" | "revision">,
  ) {
    this.bots.history.agent(agentId);
    const b = this.bots.get(botId, revision);
    if (!b.connections.some((c) => c.agentId === agentId))
      throw new HistoryError("telegram_connection_not_found");
    const id = randomUUID(),
      code = randomBytes(18).toString("base64url"),
      expires = this.bots.now() + 300000;
    if (
      Number(
        this.bots.db
          .prepare("SELECT count(*) n FROM telegramDiscoveries WHERE botId=? AND expires>?")
          .get(botId, this.bots.now())?.n,
      ) >= 20
    )
      invalid();
    this.bots.db
      .prepare("INSERT INTO telegramDiscoveries VALUES(?,?,?,?,?,?,NULL,'waiting',?)")
      .run(id, botId, revision, kind, digest(code), expires, agentId);
    if (!hasEnabledConnection(b)) this.bots.changed?.(botId);
    return {
      ...this.get(agentId, botId, id),
      command: "/connect" + (kind === "user" ? "" : "@" + b.identity.usernames[0]) + " " + code,
    };
  }
  waiting(botId: string) {
    return !!this.bots.db
      .prepare(
        "SELECT 1 FROM telegramDiscoveries JOIN agents USING(agentId) WHERE deletedAt IS NULL AND botId=? AND state='waiting' AND expires>?",
      )
      .get(botId, this.bots.now());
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
    if (!hasEnabledConnection(this.bots.get(botId))) this.bots.changed?.(botId);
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
    const row = this.bots.db
      .prepare(
        "SELECT id,kind FROM telegramDiscoveries JOIN agents USING(agentId) WHERE deletedAt IS NULL AND botId=? AND revision=? AND digest=? AND expires>? AND state='waiting'",
      )
      .get(b.botId, b.revision, digest(m.argument), now);
    if (
      !row ||
      m.private !== (row.kind === "user") ||
      (row.kind === "topic" && m.topicId === "root")
    )
      return;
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
