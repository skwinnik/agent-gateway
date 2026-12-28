import { timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { gatewayChannelSchema, maxDatabaseBytes, validate } from "./schema.ts";

const channelPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const aliasPattern = /^[A-Za-z0-9._:-]+$/;
const agentPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const verifierPattern = /^[0-9a-f]{64}$/;
const scopeBrand: unique symbol = Symbol("channel-scope");
export type ChannelScope = Readonly<{
  [scopeBrand]: true;
  channelId: string;
  chatId: string;
  topicId: string | null;
  agentId: string;
  channelIncarnation: number;
  grantIncarnation: number;
  eligibilityIncarnation: number;
}>;
type ChannelView = { id: string; enabled: boolean; hasCredential: boolean };
type ChatView = { channelId: string; chatId: string; agentIds: string[] };
type Page = { items: { id: string; agentIds: string[] }[]; nextAfter: string | null };
export type ChannelOperations = {
  initializeChannels(): void;
  listChannels(): { channels: ChannelView[] };
  createChannel(input: { id: string; enabled: boolean }): ChannelView | null;
  setChannelState(input: { id: string; enabled: boolean }): ChannelView | null;
  rotateChannelCredential(input: { id: string; verifier: string }): boolean;
  createChat(input: { channelId: string; chatId: string }): ChatView | null;
  replaceChatGrants(input: {
    channelId: string;
    chatId: string;
    agentIds: string[];
  }): ChatView | null;
  pageChats(input: { channelId: string; after: string | null; limit: number }): Page | null;
  checkChannelAccess(input: {
    verifier: string;
    destination: string;
    agentId: string;
    topic?: { id: string; parentChatId: string };
  }): "unauthorized" | "denied" | "conflict" | ChannelScope;
  isCurrent(scope: ChannelScope): boolean;
};

function channelId(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 64 ||
    !channelPattern.test(value)
  )
    throw new Error("Invalid channel input");
}
function alias(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 128 ||
    !aliasPattern.test(value)
  )
    throw new Error("Invalid channel input");
}
function agentId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !agentPattern.test(value))
    throw new Error("Invalid channel input");
}
function verifier(value: unknown): asserts value is string {
  if (typeof value !== "string" || !verifierPattern.test(value))
    throw new Error("Invalid channel input");
}
function requireChannels(db: DatabaseSync): void {
  const row = db
    .prepare("SELECT role, schema_version FROM storage_metadata WHERE singleton=1")
    .get();
  if (row?.role !== "gateway" || row.schema_version !== 4)
    throw new Error("Channel state unavailable");
}
function withinSize(db: DatabaseSync): boolean {
  const pages = db.prepare("PRAGMA page_count").get()?.page_count;
  const size = db.prepare("PRAGMA page_size").get()?.page_size;
  return typeof pages === "number" && typeof size === "number" && pages * size <= maxDatabaseBytes;
}
function count(db: DatabaseSync, sql: string): number {
  const value = db.prepare(sql).get()?.n;
  if (typeof value !== "number" || !Number.isSafeInteger(value))
    throw new Error("Invalid channel state");
  return value;
}
function mutate<T>(db: DatabaseSync, action: () => T | null): T | null {
  db.exec("SAVEPOINT channel_mutation");
  try {
    const result = action();
    if (result === null || !withinSize(db)) {
      db.exec("ROLLBACK TO channel_mutation; RELEASE channel_mutation");
      return null;
    }
    db.exec("RELEASE channel_mutation");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO channel_mutation; RELEASE channel_mutation");
    throw error;
  }
}
function channelView(row: Record<string, unknown>): ChannelView {
  channelId(row.id);
  if (
    (row.enabled !== 0 && row.enabled !== 1) ||
    (row.verifier !== null &&
      (typeof row.verifier !== "string" || !verifierPattern.test(row.verifier)))
  )
    throw new Error("Invalid channel state");
  return { id: row.id, enabled: row.enabled === 1, hasCredential: row.verifier !== null };
}
function validIncarnation(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value < Number.MAX_SAFE_INTEGER
  );
}
function grants(db: DatabaseSync, id: string, chat: string): string[] {
  const rows = db
    .prepare(
      "SELECT agent_id FROM channel_grants WHERE channel_id=? AND chat_id=? ORDER BY agent_id COLLATE BINARY",
    )
    .all(id, chat);
  if (rows.length > 64) throw new Error("Invalid channel state");
  return rows.map((row) => {
    agentId(row.agent_id);
    return row.agent_id;
  });
}
export function channelOperations(db: DatabaseSync): ChannelOperations {
  const issued = new WeakSet<object>();
  return {
    initializeChannels(): void {
      const meta = db
        .prepare("SELECT role, schema_version FROM storage_metadata WHERE singleton=1")
        .get();
      if (meta?.role !== "gateway" || (meta.schema_version !== 3 && meta.schema_version !== 4))
        throw new Error("Channel migration unavailable");
      if (meta.schema_version === 4) return;
      db.exec(gatewayChannelSchema.join(";"));
      db.exec("PRAGMA user_version=4");
      db.prepare("UPDATE storage_metadata SET schema_version=4 WHERE singleton=1").run();
      if (!withinSize(db)) throw new Error("Storage database size limit");
      validate(db, "gateway");
    },
    listChannels(): { channels: ChannelView[] } {
      requireChannels(db);
      const rows = db
        .prepare("SELECT id, enabled, verifier FROM channels ORDER BY id COLLATE BINARY")
        .all();
      if (rows.length > 32) throw new Error("Invalid channel state");
      return { channels: rows.map(channelView) };
    },
    createChannel(input: { id: string; enabled: boolean }): ChannelView | null {
      requireChannels(db);
      channelId(input?.id);
      if (typeof input.enabled !== "boolean") throw new Error("Invalid channel input");
      if (
        db.prepare("SELECT 1 FROM channels WHERE id=?").get(input.id) ||
        count(db, "SELECT count(*) AS n FROM channels") >= 32
      )
        return null;
      return mutate(db, () => {
        db.prepare("INSERT INTO channels (id, enabled) VALUES (?, ?)").run(
          input.id,
          input.enabled ? 1 : 0,
        );
        return { id: input.id, enabled: input.enabled, hasCredential: false };
      });
    },
    setChannelState(input: { id: string; enabled: boolean }): ChannelView | null {
      requireChannels(db);
      channelId(input?.id);
      if (typeof input.enabled !== "boolean") throw new Error("Invalid channel input");
      const row = db
        .prepare("SELECT id, enabled, verifier, incarnation FROM channels WHERE id=?")
        .get(input.id);
      if (!row) return null;
      const view = channelView(row);
      if (!validIncarnation(row.incarnation)) throw new Error("Invalid channel state");
      if (view.enabled !== input.enabled) {
        db.prepare("UPDATE channels SET enabled=?, incarnation=incarnation+1 WHERE id=?").run(
          input.enabled ? 1 : 0,
          input.id,
        );
      }
      return { ...view, enabled: input.enabled };
    },
    rotateChannelCredential(input: { id: string; verifier: string }): boolean {
      requireChannels(db);
      channelId(input?.id);
      verifier(input?.verifier);
      const row = db.prepare("SELECT verifier, incarnation FROM channels WHERE id=?").get(input.id);
      if (
        !row ||
        row.verifier === input.verifier ||
        db
          .prepare("SELECT 1 FROM channels WHERE verifier=? AND id<>?")
          .get(input.verifier, input.id)
      )
        return false;
      if (!validIncarnation(row.incarnation)) throw new Error("Invalid channel state");
      return (
        mutate(db, () => {
          db.prepare("UPDATE channels SET verifier=?, incarnation=incarnation+1 WHERE id=?").run(
            input.verifier,
            input.id,
          );
          return true;
        }) === true
      );
    },
    createChat(input: { channelId: string; chatId: string }): ChatView | null {
      requireChannels(db);
      channelId(input?.channelId);
      alias(input?.chatId);
      if (
        !db.prepare("SELECT 1 FROM channels WHERE id=?").get(input.channelId) ||
        db
          .prepare("SELECT 1 FROM channel_chats WHERE channel_id=? AND id=?")
          .get(input.channelId, input.chatId) ||
        count(db, "SELECT count(*) AS n FROM channel_chats") >= 4096
      )
        return null;
      return mutate(db, () => {
        db.prepare("INSERT INTO channel_chats (channel_id, id) VALUES (?, ?)").run(
          input.channelId,
          input.chatId,
        );
        return { channelId: input.channelId, chatId: input.chatId, agentIds: [] };
      });
    },
    replaceChatGrants(input: {
      channelId: string;
      chatId: string;
      agentIds: string[];
    }): ChatView | null {
      requireChannels(db);
      channelId(input?.channelId);
      alias(input?.chatId);
      if (!Array.isArray(input.agentIds) || input.agentIds.length > 64)
        throw new Error("Invalid channel input");
      for (const id of input.agentIds) agentId(id);
      const ids = [...input.agentIds].sort();
      if (new Set(ids).size !== ids.length) throw new Error("Invalid channel input");
      const chat = db
        .prepare("SELECT grant_incarnation FROM channel_chats WHERE channel_id=? AND id=?")
        .get(input.channelId, input.chatId);
      if (!chat) return null;
      if (!validIncarnation(chat.grant_incarnation)) throw new Error("Invalid channel state");
      for (const id of ids)
        if (!db.prepare("SELECT 1 FROM agents WHERE id=? AND disabled=0").get(id)) return null;
      const existing = grants(db, input.channelId, input.chatId).length;
      if (count(db, "SELECT count(*) AS n FROM channel_grants") - existing + ids.length > 65536)
        return null;
      return mutate(db, () => {
        db.prepare("DELETE FROM channel_grants WHERE channel_id=? AND chat_id=?").run(
          input.channelId,
          input.chatId,
        );
        const insert = db.prepare(
          "INSERT INTO channel_grants (channel_id, chat_id, agent_id) VALUES (?, ?, ?)",
        );
        for (const id of ids) insert.run(input.channelId, input.chatId, id);
        db.prepare(
          "UPDATE channel_chats SET grant_incarnation=grant_incarnation+1 WHERE channel_id=? AND id=?",
        ).run(input.channelId, input.chatId);
        return { channelId: input.channelId, chatId: input.chatId, agentIds: ids };
      });
    },
    pageChats(input: { channelId: string; after: string | null; limit: number }): Page | null {
      requireChannels(db);
      channelId(input?.channelId);
      if (input.after !== null) alias(input.after);
      if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100)
        throw new Error("Invalid channel input");
      if (!db.prepare("SELECT 1 FROM channels WHERE id=?").get(input.channelId)) return null;
      const rows = db
        .prepare(
          "SELECT id FROM channel_chats WHERE channel_id=? AND id>? ORDER BY id COLLATE BINARY LIMIT ?",
        )
        .all(input.channelId, input.after ?? "", input.limit + 1);
      const items: Page["items"] = [];
      for (const row of rows.slice(0, input.limit)) {
        alias(row.id);
        const item = { id: row.id, agentIds: grants(db, input.channelId, row.id) };
        const more = rows.length > items.length + 1;
        const candidate = { items: [...items, item], nextAfter: more ? row.id : null };
        if (Buffer.byteLength(JSON.stringify(candidate), "utf8") > 128 * 1024) break;
        items.push(item);
      }
      if (rows.length && !items.length) throw new Error("Channel page item too large");
      const nextAfter = rows.length > items.length ? (items[items.length - 1]?.id ?? null) : null;
      return { items, nextAfter };
    },
    checkChannelAccess(input: {
      verifier: string;
      destination: string;
      agentId: string;
      topic?: { id: string; parentChatId: string };
    }): "unauthorized" | "denied" | "conflict" | ChannelScope {
      requireChannels(db);
      verifier(input?.verifier);
      alias(input?.destination);
      agentId(input?.agentId);
      if (input.topic !== undefined) {
        alias(input.topic?.id);
        alias(input.topic?.parentChatId);
        if (input.destination !== input.topic.parentChatId)
          throw new Error("Invalid channel input");
      }
      const target = Buffer.from(input.verifier, "hex");
      const channels = db.prepare("SELECT id, enabled, verifier, incarnation FROM channels").all();
      if (channels.length > 32) throw new Error("Invalid channel state");
      let matched: Record<string, unknown> | null = null;
      for (const row of channels) {
        if (row.verifier !== null) {
          verifier(row.verifier);
          if (timingSafeEqual(target, Buffer.from(row.verifier, "hex"))) matched = row;
        }
      }
      if (!matched || matched.enabled !== 1) return "unauthorized";
      channelId(matched.id);
      if (!validIncarnation(matched.incarnation)) throw new Error("Invalid channel state");
      const channel = matched.id;
      const existing =
        input.topic === undefined
          ? null
          : db
              .prepare("SELECT parent_chat_id FROM channel_topics WHERE channel_id=? AND id=?")
              .get(channel, input.topic.id);
      if (existing && existing.parent_chat_id !== input.destination) return "conflict";
      const chat = db
        .prepare("SELECT grant_incarnation FROM channel_chats WHERE channel_id=? AND id=?")
        .get(channel, input.destination);
      const agent = db
        .prepare("SELECT disabled, eligibility_incarnation FROM agents WHERE id=?")
        .get(input.agentId);
      if (
        !chat ||
        !agent ||
        agent.disabled !== 0 ||
        !db
          .prepare("SELECT 1 FROM channel_grants WHERE channel_id=? AND chat_id=? AND agent_id=?")
          .get(channel, input.destination, input.agentId)
      )
        return "denied";
      if (
        !validIncarnation(chat.grant_incarnation) ||
        !validIncarnation(agent.eligibility_incarnation)
      )
        throw new Error("Invalid channel state");
      if (input.topic !== undefined && !existing) {
        if (count(db, "SELECT count(*) AS n FROM channel_topics") >= 16384) return "conflict";
        const topicId = input.topic.id;
        const added = mutate(db, () => {
          db.prepare(
            "INSERT INTO channel_topics (channel_id, id, parent_chat_id) VALUES (?, ?, ?)",
          ).run(channel, topicId, input.destination);
          return true;
        });
        if (!added) return "conflict";
      }
      const scope: ChannelScope = Object.freeze({
        [scopeBrand]: true as const,
        channelId: channel,
        chatId: input.destination,
        topicId: input.topic?.id ?? null,
        agentId: input.agentId,
        channelIncarnation: matched.incarnation,
        grantIncarnation: chat.grant_incarnation,
        eligibilityIncarnation: agent.eligibility_incarnation,
      });
      issued.add(scope);
      return scope;
    },
    isCurrent(scope: ChannelScope): boolean {
      requireChannels(db);
      if (typeof scope !== "object" || scope === null || !issued.has(scope)) return false;
      const channel = db
        .prepare("SELECT enabled, incarnation FROM channels WHERE id=?")
        .get(scope.channelId);
      const chat = db
        .prepare("SELECT grant_incarnation FROM channel_chats WHERE channel_id=? AND id=?")
        .get(scope.channelId, scope.chatId);
      const agent = db
        .prepare("SELECT disabled, eligibility_incarnation FROM agents WHERE id=?")
        .get(scope.agentId);
      if (
        !channel ||
        !chat ||
        !agent ||
        channel.enabled !== 1 ||
        agent.disabled !== 0 ||
        channel.incarnation !== scope.channelIncarnation ||
        chat.grant_incarnation !== scope.grantIncarnation ||
        agent.eligibility_incarnation !== scope.eligibilityIncarnation ||
        !db
          .prepare("SELECT 1 FROM channel_grants WHERE channel_id=? AND chat_id=? AND agent_id=?")
          .get(scope.channelId, scope.chatId, scope.agentId)
      )
        return false;
      return (
        scope.topicId === null ||
        !!db
          .prepare("SELECT 1 FROM channel_topics WHERE channel_id=? AND id=? AND parent_chat_id=?")
          .get(scope.channelId, scope.topicId, scope.chatId)
      );
    },
  };
}
