import { z } from "zod";

export const numericId = z.string().regex(/^[1-9][0-9]{0,19}$/);
const groupId = z.string().regex(/^-[1-9][0-9]{0,19}$/);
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
const base = z.strictObject({ agentId: z.uuidv4(), busy, steering, whoCanApprove: reviewers });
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
export const bot = z.strictObject({
  botId: z.uuidv4(),
  identity,
  settings,
  enabled: z.boolean(),
  revision: z.int().positive(),
  status: z.enum(["disabled", "connecting", "polling", "error"]),
  diagnostic: z.string().nullable(),
});
export type Bot = z.infer<typeof bot>;
export type Settings = z.infer<typeof settings>;
export type Group = z.infer<typeof group>;
export type Topic = Group["topics"][number];
export type Reviewers = z.infer<typeof reviewers>;
export function defaults(agentId: string): Settings {
  return {
    agentId,
    busy: "steer",
    steering: { who: "author", triggers: ["mention", "original"] },
    whoCanApprove: { kind: "everyone" },
    private: { enabled: false, users: [] },
    groups: [],
  };
}
import type { Incoming, Location } from "./normalize";

type Effective = Pick<Settings, "agentId" | "busy" | "steering" | "whoCanApprove"> &
  Pick<Group, "audience" | "response">;
export function effective(s: Settings, where: Location): Effective | undefined {
  const { agentId, busy, steering, whoCanApprove } = s;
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
    agentId: t?.agentId ?? g.agentId ?? agentId,
    busy: t?.busy ?? g.busy ?? busy,
    steering: t?.steering ?? g.steering ?? steering,
    whoCanApprove: t?.whoCanApprove ?? g.whoCanApprove ?? whoCanApprove,
    response: t?.response ?? g.response,
    audience: t?.audience ?? g.audience,
  };
}
export function access(b: Bot, w: Location, senderId: string) {
  if (!b.enabled || (w.private && w.chatId !== senderId)) return;
  const p = effective(b.settings, w);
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
