import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { groupId, numericId, topicId } from "./policy";

const name = z.string().nullable();
const user = z.strictObject({ userId: numericId, name });
const group = z.strictObject({ chatId: groupId, name });
const topic = z.strictObject({ topicId, name });
export const directory = z.strictObject({
  users: z.array(user),
  groups: z.array(group.extend({ topics: z.array(topic) })),
});
export type Directory = z.infer<typeof directory>;

export const directoryEntry = z.discriminatedUnion("kind", [
  user.extend({ kind: z.literal("user") }),
  group.extend({ kind: z.literal("group") }),
  topic.extend({ kind: z.literal("topic"), chatId: groupId, groupName: name }),
]);
export type DirectoryEntry = z.infer<typeof directoryEntry>;

export function readDirectory(db: DatabaseSync): Directory {
  const users = db
    .prepare("SELECT userId,name FROM telegramUsers ORDER BY name COLLATE NOCASE,userId")
    .all();
  const groups = db
    .prepare("SELECT chatId,name FROM telegramGroups ORDER BY name COLLATE NOCASE,chatId")
    .all();
  const byGroup = new Map(groups.map((row) => [row.chatId, [] as unknown[]]));
  for (const { chatId, ...item } of db
    .prepare("SELECT chatId,topicId,name FROM telegramTopics ORDER BY name COLLATE NOCASE,topicId")
    .iterate()) {
    byGroup.get(chatId)!.push(item);
  }
  return directory.parse({
    users,
    groups: groups.map((row) => ({ ...row, topics: byGroup.get(row.chatId) })),
  });
}

// The caller commits the identity and the challenge consumption in the same transaction.
export function saveEntry(db: DatabaseSync, entry: DirectoryEntry): DirectoryEntry {
  if (entry.kind === "user") {
    const row = db
      .prepare(`INSERT INTO telegramUsers(userId,name) VALUES(?,?)
 ON CONFLICT(userId) DO UPDATE SET name=coalesce(excluded.name,telegramUsers.name) RETURNING name`)
      .get(entry.userId, entry.name);
    return { ...entry, name: name.parse(row?.name) };
  }
  const parent = db
    .prepare(`INSERT INTO telegramGroups(chatId,name) VALUES(?,?)
 ON CONFLICT(chatId) DO UPDATE SET name=coalesce(excluded.name,telegramGroups.name) RETURNING name`)
    .get(entry.chatId, entry.kind === "group" ? entry.name : entry.groupName);
  const groupName = name.parse(parent?.name);
  if (entry.kind === "group") return { ...entry, name: groupName };
  const row = db
    .prepare(`INSERT INTO telegramTopics(chatId,topicId,name) VALUES(?,?,?)
 ON CONFLICT(chatId,topicId) DO UPDATE SET name=coalesce(excluded.name,telegramTopics.name) RETURNING name`)
    .get(entry.chatId, entry.topicId, entry.name);
  return { ...entry, groupName, name: name.parse(row?.name) };
}
