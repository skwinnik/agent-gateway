import type { Agent } from "../resources";
import type { Directory } from "../telegram/directory";
import type { Assignment } from "../telegram/policy";
import { listLabels } from "./list-labels";

export function agentLabels(agents: Agent[], connected: string[]) {
  const entries = new Map(agents.map((a) => [a.agentId, a.name]));
  for (const id of connected) if (!entries.has(id)) entries.set(id, "Deleted agent");
  return listLabels(entries);
}

function name(value: string | null, id: string, fallback: string) {
  return value?.trim() && value !== id ? value : fallback;
}

export function directoryLabels(data?: Directory, assignments: Assignment[] = []) {
  const users = new Map(data?.users.map((u) => [u.userId, name(u.name, u.userId, "Unnamed user")]));
  const groups = new Map<string, string>();
  const topics = new Map<string, Map<string, string>>();
  for (const g of data?.groups ?? []) {
    groups.set(g.chatId, name(g.name, g.chatId, "Unnamed group"));
    topics.set(
      g.chatId,
      new Map(
        g.topics.map((t) => [
          t.topicId,
          t.topicId === "general" ? "General" : name(t.name, t.topicId, "Unnamed topic"),
        ]),
      ),
    );
  }
  // Saved grants can predate the directory. Keep them distinct without making them options.
  for (const a of assignments) {
    if (a.audience.kind === "selected") {
      for (const id of a.audience.users) if (!users.has(id)) users.set(id, "Unknown user");
    }
    if (a.kind === "private") continue;
    if (!groups.has(a.chatId)) groups.set(a.chatId, "Unknown group");
    if (a.kind === "topic") {
      const entries = topics.get(a.chatId) ?? new Map<string, string>();
      if (!entries.has(a.topicId))
        entries.set(a.topicId, a.topicId === "general" ? "General" : "Unknown topic");
      topics.set(a.chatId, entries);
    }
  }
  const userNames = listLabels(users);
  const groupNames = listLabels(groups);
  for (const [id, values] of topics) topics.set(id, listLabels(values));
  const user = (id: string) => userNames.get(id) ?? "Unknown user";
  const group = (id: string) => groupNames.get(id) ?? "Unknown group";
  const topic = (chatId: string, id: string) =>
    topics.get(chatId)?.get(id) ?? (id === "general" ? "General" : "Unknown topic");
  function options(kind: "user" | "group" | "topic", chatId = "") {
    if (kind === "user")
      return data?.users.map(({ userId }) => ({ value: userId, label: user(userId) })) ?? [];
    if (kind === "group")
      return data?.groups.map(({ chatId }) => ({ value: chatId, label: group(chatId) })) ?? [];
    return (
      data?.groups
        .find((g) => g.chatId === chatId)
        ?.topics.map(({ topicId }) => ({ value: topicId, label: topic(chatId, topicId) })) ?? []
    );
  }
  return { user, group, topic, options };
}
export type DirectoryLabels = ReturnType<typeof directoryLabels>;
