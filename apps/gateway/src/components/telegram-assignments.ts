import { agentLabels, type DirectoryLabels } from "./telegram-labels";
import type { Agent } from "../resources";
import {
  claims,
  scopeKey,
  type Assignment,
  type AssignmentConflict,
  type Connection,
  type Group,
  type Move,
  type Settings,
} from "../telegram/policy";

export function assignmentLabels(agents: Agent[], connected: string[], directory: DirectoryLabels) {
  const names = agentLabels(agents, connected);
  const available = new Set(agents.filter((a) => a.available).map((a) => a.agentId));
  return {
    agent(id: string) {
      return (names.get(id) ?? "Deleted agent") + (available.has(id) ? "" : " · Unavailable");
    },
    audience(a: Group["audience"]) {
      return a.kind === "everyone"
        ? "Everyone"
        : a.users.map(directory.user).join(", ") || "Nobody";
    },
    location(a: Assignment | AssignmentConflict) {
      if (a.kind === "private") return "Private user · " + directory.user(a.userId);
      return (
        directory.group(a.chatId) +
        " · " +
        (a.kind === "all" ? "All topics" : directory.topic(a.chatId, a.topicId))
      );
    },
  };
}
type Labels = ReturnType<typeof assignmentLabels>;
function destination(labels: Labels, a: Assignment) {
  const audience =
    a.kind === "private" && !a.privateEnabled
      ? "Private chats disabled"
      : labels.audience(a.audience);
  return [labels.agent(a.ownerId), a.enabled ? "Enabled" : "Disabled", audience].join(" · ");
}
export function conflictLabel(conflict: AssignmentConflict, labels: Labels) {
  return labels.location(conflict) + " is reserved by " + labels.agent(conflict.ownerId);
}
export function exceptions(rows: Assignment[], chatId: string, labels: Labels) {
  return rows.flatMap((a) =>
    a.kind === "topic" && a.chatId === chatId
      ? [labels.location(a) + " → " + destination(labels, a)]
      : [],
  );
}
export function coverage(rows: Assignment[], id: string, labels: Labels) {
  return rows
    .filter((a) => a.ownerId === id)
    .flatMap((a) => [
      labels.location(a) +
        " · " +
        (a.kind === "private" && !a.privateEnabled
          ? "Private chats disabled"
          : labels.audience(a.audience)),
      ...(a.kind === "all"
        ? exceptions(
            rows.filter((t) => t.ownerId !== id),
            a.chatId,
            labels,
          ).map((line) => "Exception · " + line)
        : []),
    ]);
}
export function releases(saved: Connection, next: Assignment[], labels: Labels) {
  const after = new Map(next.map((a) => [scopeKey(a), a]));
  return claims(saved).flatMap((a) => {
    if (a.kind !== "topic" || after.has(scopeKey(a))) return [];
    const fallback = after.get(scopeKey({ kind: "all", chatId: a.chatId }));
    return [labels.location(a) + " → " + (fallback ? destination(labels, fallback) : "No access")];
  });
}
export function planSettings(
  rows: Assignment[],
  selected: Connection,
  settings: Settings,
  labels: Labels,
) {
  const next = new Map(
    rows.filter((a) => a.ownerId !== selected.agentId).map((a) => [scopeKey(a), a]),
  );
  const moves: Move[] = [],
    warnings: string[] = [];
  for (const a of claims({ ...selected, settings })) {
    const key = scopeKey(a);
    const before = next.get(key);
    if (before) {
      const fromAgentId = before.ownerId;
      if (a.kind === "private") moves.push({ fromAgentId, kind: a.kind, userId: a.userId });
      else if (a.kind === "all") moves.push({ fromAgentId, kind: a.kind, chatId: a.chatId });
      else moves.push({ fromAgentId, kind: a.kind, chatId: a.chatId, topicId: a.topicId });
      warnings.push(
        labels.location(a) +
          " is reserved by " +
          destination(labels, before) +
          " → " +
          destination(labels, a),
      );
    }
    next.set(key, a);
  }
  const assignments = [...next.values()];
  return { moves, warnings, assignments, released: releases(selected, assignments, labels) };
}
