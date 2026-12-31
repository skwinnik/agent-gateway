import { z } from "zod";

export const numericId = z.string().regex(/^[1-9][0-9]{0,19}$/);
export const groupId = z.string().regex(/^-[1-9][0-9]{0,19}$/);
export const topicId = z.union([z.literal("general"), numericId]);
const unique = (values: string[]) => new Set(values).size === values.length;
const users = z.array(numericId).refine(unique);
export const audience = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("everyone") }),
  z.strictObject({ kind: z.literal("selected"), users }),
]);
export const reviewers = z.discriminatedUnion("kind", [
  ...audience.options,
  z.strictObject({ kind: z.literal("author") }),
  z.strictObject({ kind: z.literal("nobody") }),
]);
export const busy = z.enum(["queue", "steer"]);
const trigger = z.enum(["mention", "original", "bot"]);
export const steering = z.strictObject({
  who: z.enum(["author", "everyone"]),
  triggers: z.union([z.literal("any"), z.array(trigger).min(1).max(3).refine(unique)]),
});
const base = z.strictObject({ busy, steering, whoCanApprove: reviewers });
const responding = { audience, response: z.enum(["all", "addressed"]) };
const topic = base.extend(responding).partial().extend({ topicId });
export const group = base.partial().extend({
  chatId: groupId,
  ...responding,
  topicScope: z.enum(["all", "selected"]),
  topics: z.array(topic).refine((list) => unique(list.map((t) => t.topicId))),
});
export const settings = base.extend({
  private: z.strictObject({
    enabled: z.boolean(),
    users,
    busy: busy.optional(),
    whoCanApprove: reviewers.optional(),
  }),
  groups: z.array(group).refine((list) => unique(list.map((g) => g.chatId))),
});
export const identity = z.strictObject({
  id: numericId,
  usernames: z.array(z.string().regex(/^[a-zA-Z0-9_]{1,64}$/)).min(1),
  privacy: z.boolean().nullable(),
  privateTopics: z.boolean().nullable(),
  canJoin: z.boolean().nullable(),
});
export const connection = z.strictObject({
  agentId: z.uuidv4(),
  enabled: z.boolean(),
  settings,
});
export type Connection = z.infer<typeof connection>;
export const bot = z.strictObject({
  botId: z.uuidv4(),
  identity,
  connections: z.array(connection).refine((list) => unique(list.map((c) => c.agentId))),
  revision: z.int().positive(),
  status: z.enum(["idle", "connecting", "polling", "error"]),
  diagnostic: z.string().nullable(),
});
export type Bot = z.infer<typeof bot>;
export type Settings = z.infer<typeof settings>;
export type Group = z.infer<typeof group>;
export type Topic = Group["topics"][number];
export type Reviewers = z.infer<typeof reviewers>;
export function hasEnabledConnection(b: Pick<Bot, "connections">) {
  return b.connections.some((c) => c.enabled);
}
export function newConnection(agentId: string): Connection {
  return { agentId, enabled: false, settings: defaults() };
}
export function defaults(): Settings {
  return {
    busy: "steer",
    steering: { who: "author", triggers: ["mention", "original"] },
    whoCanApprove: { kind: "everyone" },
    private: { enabled: false, users: [] },
    groups: [],
  };
}
import type { Incoming, Location } from "./normalize";

const privateScope = z.strictObject({ kind: z.literal("private"), userId: numericId });
const allScope = z.strictObject({ kind: z.literal("all"), chatId: groupId });
const topicScope = z.strictObject({ kind: z.literal("topic"), chatId: groupId, topicId });
const agents = { ownerId: z.uuidv4(), agentId: z.uuidv4() };
export const assignmentConflict = z.discriminatedUnion("kind", [
  privateScope.extend(agents),
  allScope.extend(agents),
  topicScope.extend(agents),
]);
export type AssignmentConflict = z.infer<typeof assignmentConflict>;
const state = { ownerId: z.uuidv4(), enabled: z.boolean(), audience };
export const assignment = z.discriminatedUnion("kind", [
  privateScope.extend({ ...state, privateEnabled: z.boolean() }),
  allScope.extend(state),
  topicScope.extend(state),
]);
export type Assignment = z.infer<typeof assignment>;
const source = { fromAgentId: z.uuidv4() };
export const move = z.discriminatedUnion("kind", [
  privateScope.extend(source),
  allScope.extend(source),
  topicScope.extend(source),
]);
export type Move = z.infer<typeof move>;
type Scope = z.infer<typeof privateScope | typeof allScope | typeof topicScope>;

export function scopeKey(scope: Scope) {
  if (scope.kind === "private") return "user/" + scope.userId;
  return scope.chatId + "/" + (scope.kind === "all" ? "all" : scope.topicId);
}
export function claims({ agentId: ownerId, enabled, settings }: Connection): Assignment[] {
  const result: Assignment[] = settings.private.users.map((userId) => ({
    kind: "private",
    userId,
    ownerId,
    enabled,
    privateEnabled: settings.private.enabled,
    audience: { kind: "selected", users: [userId] },
  }));
  for (const g of settings.groups) {
    const base = { ownerId, enabled, chatId: g.chatId };
    if (g.topicScope === "all") result.push({ ...base, kind: "all", audience: g.audience });
    for (const t of g.topics)
      result.push({
        ...base,
        kind: "topic",
        topicId: t.topicId,
        audience: t.audience ?? g.audience,
      });
  }
  return result;
}

export function assignments(connections: Connection[]) {
  const users = new Map<string, Connection>();
  const groups = new Map<string, Connection>();
  const topics = new Map<string, Connection>();
  const conflicts: AssignmentConflict[] = [];
  for (const c of connections) {
    const { agentId, settings } = c;
    for (const userId of settings.private.users) {
      const ownerId = users.get(userId)?.agentId;
      if (ownerId) conflicts.push({ kind: "private", userId, ownerId, agentId });
      else users.set(userId, c);
    }
    for (const { chatId, topicScope, topics: rules } of settings.groups) {
      if (topicScope === "all") {
        const ownerId = groups.get(chatId)?.agentId;
        if (ownerId) conflicts.push({ kind: "all", chatId, ownerId, agentId });
        else groups.set(chatId, c);
      }
      for (const { topicId } of rules) {
        const key = chatId + "/" + topicId;
        const ownerId = topics.get(key)?.agentId;
        if (ownerId) conflicts.push({ kind: "topic", chatId, topicId, ownerId, agentId });
        else topics.set(key, c);
      }
    }
  }
  function owner(w: Location) {
    if (w.private) return users.get(w.chatId);
    return topics.get(w.chatId + "/" + w.topicId) ?? groups.get(w.chatId);
  }
  return { owner, conflicts };
}

type Effective = Pick<Connection, "agentId"> &
  Pick<Settings, "busy" | "steering" | "whoCanApprove"> &
  Pick<Group, "audience" | "response">;
export function effective(b: Pick<Bot, "connections">, where: Location): Effective | undefined {
  const c = assignments(b.connections).owner(where);
  if (!c?.enabled) return;
  const { agentId, settings: s } = c;
  const { busy, steering, whoCanApprove } = s;
  if (where.private) {
    if (!s.private.enabled) return;
    return {
      agentId,
      busy: s.private.busy ?? busy,
      steering: { who: "everyone", triggers: "any" },
      whoCanApprove: s.private.whoCanApprove ?? whoCanApprove,
      response: "all",
      audience: { kind: "selected", users: s.private.users },
    };
  }
  const g = s.groups.find((g) => g.chatId === where.chatId);
  if (!g) return;
  const t = g.topics.find((t) => t.topicId === where.topicId);
  if (g.topicScope === "selected" && !t) return;
  return {
    agentId,
    busy: t?.busy ?? g.busy ?? busy,
    steering: t?.steering ?? g.steering ?? steering,
    whoCanApprove: t?.whoCanApprove ?? g.whoCanApprove ?? whoCanApprove,
    response: t?.response ?? g.response,
    audience: t?.audience ?? g.audience,
  };
}
export function access(b: Bot, w: Location, senderId: string) {
  if (w.private && w.chatId !== senderId) return;
  const p = effective(b, w);
  if (p && (p.audience.kind === "everyone" || p.audience.users.includes(senderId))) return p;
}
export function addressed(p: Effective, m: Incoming) {
  return p.response === "all" || m.mention || m.addressedCommand || m.replyBot;
}
// The caller looks up the current owner by connection, chat and actual topic.
export type Author = Pick<Incoming, "senderId" | "messageId">;
export function disposition(b: Bot, m: Incoming, current?: Author) {
  const p = access(b, m, m.senderId);
  if (!p || m.command) return "ignore";
  const { who, triggers } = p.steering;
  const eligible =
    current && p.busy === "steer" && (who === "everyone" || current.senderId === m.senderId);
  const original =
    eligible &&
    triggers !== "any" &&
    triggers.includes("original") &&
    current.messageId === m.replyId;
  if (!addressed(p, m) && !original) return "ignore";
  if (!current) return "start";
  if (
    eligible &&
    (original ||
      triggers === "any" ||
      (triggers.includes("mention") && m.mention) ||
      (triggers.includes("bot") && m.replyBot))
  )
    return "steer";
  return "queue";
}

export function canReview(b: Bot, w: Location, actor: string, author: string) {
  const policy = access(b, w, actor)?.whoCanApprove;
  return (
    policy?.kind === "everyone" ||
    (policy?.kind === "author" && actor === author) ||
    (policy?.kind === "selected" && policy.users.includes(actor))
  );
}
