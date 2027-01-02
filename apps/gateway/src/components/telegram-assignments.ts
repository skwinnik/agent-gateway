import { agentLabels, type DirectoryLabels } from "./telegram-labels";
import type { Agent } from "../resources";
import {
  claims,
  scopeKey,
  type Assignment,
  type Connection,
  type Group,
  type Move,
  type Settings,
} from "../telegram/policy";

export function assignmentLabels(agents: Agent[], connected: string[], directory: DirectoryLabels) {
  const names = agentLabels(agents, connected);
  const available = new Set(agents.filter((a) => a.available).map((a) => a.agentId));
  return {
    agent: (id: string) => names.get(id) ?? "Deleted agent",
    available: (id: string) => available.has(id),
    directory,
    audience(a: Group["audience"]) {
      return a.kind === "everyone"
        ? "Everyone"
        : a.users.map(directory.user).join(", ") || "Nobody";
    },
  };
}

export type AssignmentLabels = ReturnType<typeof assignmentLabels>;
export type AssignmentChange =
  | { kind: "move"; before: Assignment; after: Assignment; unchanged: Assignment[] }
  | { kind: "release"; before: Assignment; after: Assignment | undefined };

export function sameAudience(a: Group["audience"], b: Group["audience"]) {
  if (a.kind === "everyone" || b.kind === "everyone") return a.kind === b.kind;
  const users = new Set(a.users);
  return a.users.length === b.users.length && b.users.every((id) => users.has(id));
}

export function exceptions(rows: Assignment[], chatId: string) {
  return rows.filter((a) => a.kind === "topic" && a.chatId === chatId);
}

export function coverage(rows: Assignment[], id: string) {
  return rows
    .filter((a) => a.ownerId === id)
    .map((a) => ({
      assignment: a,
      exceptions:
        a.kind === "all" ? exceptions(rows, a.chatId).filter((t) => t.ownerId !== id) : [],
    }));
}

export function releases(saved: Connection, next: Assignment[]): AssignmentChange[] {
  const after = new Map(next.map((a) => [scopeKey(a), a]));
  return claims(saved).flatMap((before) => {
    if (before.kind !== "topic" || after.has(scopeKey(before))) return [];
    const fallback = after.get(scopeKey({ kind: "all", chatId: before.chatId }));
    return [{ kind: "release" as const, before, after: fallback }];
  });
}
export function planSettings(rows: Assignment[], selected: Connection, settings: Settings) {
  const next = new Map(
    rows.filter((a) => a.ownerId !== selected.agentId).map((a) => [scopeKey(a), a]),
  );
  const moves: Move[] = [],
    changes: AssignmentChange[] = [];
  for (const a of claims({ ...selected, settings })) {
    const key = scopeKey(a);
    const before = next.get(key);
    if (before) {
      const fromAgentId = before.ownerId;
      if (a.kind === "private") moves.push({ fromAgentId, kind: a.kind, userId: a.userId });
      else if (a.kind === "all") moves.push({ fromAgentId, kind: a.kind, chatId: a.chatId });
      else moves.push({ fromAgentId, kind: a.kind, chatId: a.chatId, topicId: a.topicId });
      changes.push({ kind: "move", before, after: a, unchanged: [] });
    }
    next.set(key, a);
  }
  const assignments = [...next.values()];
  const saved = new Map(rows.map((a) => [scopeKey(a), a]));
  for (const change of changes) {
    if (change.kind !== "move" || change.after.kind !== "all") continue;
    change.unchanged = exceptions(assignments, change.after.chatId).filter((topic) => {
      const prior = saved.get(scopeKey(topic));
      return prior?.ownerId === topic.ownerId && sameAudience(prior.audience, topic.audience);
    });
  }
  changes.push(...releases(selected, assignments));
  return { moves, changes, assignments };
}
