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

export function agentLabel(agents: Agent[], id: string) {
  const found = agents.find((a) => a.agentId === id);
  return [found?.name ?? "Deleted agent", id, found?.available ? "" : "Unavailable"]
    .filter(Boolean)
    .join(" · ");
}
export function audienceLabel(a: Group["audience"]) {
  return a.kind === "everyone" ? "Everyone" : a.users.join(", ") || "Nobody";
}
function location(a: Assignment | AssignmentConflict) {
  if (a.kind === "private") return "Private user " + a.userId;
  return (
    a.chatId +
    " · " +
    (a.kind === "all" ? "All topics" : a.topicId === "general" ? "General" : "Topic " + a.topicId)
  );
}
function destination(agents: Agent[], a: Assignment) {
  const audience =
    a.kind === "private" && !a.privateEnabled
      ? "Private chats disabled"
      : audienceLabel(a.audience);
  return [agentLabel(agents, a.ownerId), a.enabled ? "Enabled" : "Disabled", audience].join(" · ");
}
export function conflictLabel(conflict: AssignmentConflict, agents: Agent[]) {
  return location(conflict) + " is reserved by " + agentLabel(agents, conflict.ownerId);
}
export function exceptions(rows: Assignment[], chatId: string, agents: Agent[]) {
  return rows.flatMap((a) =>
    a.kind === "topic" && a.chatId === chatId ? [location(a) + " → " + destination(agents, a)] : [],
  );
}
export function coverage(rows: Assignment[], id: string, agents: Agent[]) {
  return rows
    .filter((a) => a.ownerId === id)
    .flatMap((a) => [
      location(a) +
        " · " +
        (a.kind === "private" && !a.privateEnabled
          ? "Private chats disabled"
          : audienceLabel(a.audience)),
      ...(a.kind === "all"
        ? exceptions(
            rows.filter((t) => t.ownerId !== id),
            a.chatId,
            agents,
          ).map((line) => "Exception · " + line)
        : []),
    ]);
}
export function releases(saved: Connection, next: Assignment[], agents: Agent[]) {
  const after = new Map(next.map((a) => [scopeKey(a), a]));
  return claims(saved).flatMap((a) => {
    if (a.kind !== "topic" || after.has(scopeKey(a))) return [];
    const fallback = after.get(scopeKey({ kind: "all", chatId: a.chatId }));
    return [location(a) + " → " + (fallback ? destination(agents, fallback) : "No access")];
  });
}
export function planSettings(
  rows: Assignment[],
  selected: Connection,
  settings: Settings,
  agents: Agent[],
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
        location(a) +
          " is reserved by " +
          destination(agents, before) +
          " → " +
          destination(agents, a),
      );
    }
    next.set(key, a);
  }
  const assignments = [...next.values()];
  return { moves, warnings, assignments, released: releases(selected, assignments, agents) };
}
