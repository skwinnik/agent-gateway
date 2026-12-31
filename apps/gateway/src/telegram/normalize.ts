import { z } from "zod";
import type { Bot } from "./policy";

const positive = z.int().positive();
export const user = z.object({
  id: positive,
  is_bot: z.boolean(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
});
export const origin = z.object({
  message_id: positive,
  chat: z.object({
    id: z.int(),
    type: z.enum(["private", "group", "supergroup"]),
    is_forum: z.boolean().optional(),
    title: z.string().optional(),
  }),
  is_topic_message: z.boolean().optional(),
  message_thread_id: positive.optional(),
});
const message = origin.extend({
  from: user,
  text: z
    .string()
    .max(4096)
    .refine((t) => !!t.trim()),
  date: z.int().nonnegative(),
  sender_chat: z.never().optional(),
  sender_business_bot: z.never().optional(),
  business_connection_id: z.never().optional(),
  guest_query_id: z.never().optional(),
  via_bot: z.never().optional(),
  entities: z
    .array(z.object({ type: z.string(), offset: z.int().nonnegative(), length: positive }))
    .default([]),
  reply_to_message: origin
    .extend({
      from: user.optional(),
      forum_topic_created: z.object({ name: z.string() }).optional(),
    })
    .optional(),
  forward_origin: z.unknown().optional(),
  forward_date: z.unknown().optional(),
  is_automatic_forward: z.boolean().optional(),
});
export type Location = { chatId: string; topicId: string; private: boolean };
export function location(m: z.infer<typeof origin>): Location | undefined {
  const direct = m.chat.type === "private";
  if (direct ? m.chat.id <= 0 : m.chat.id >= 0) return;
  const forum = m.chat.type === "supergroup" && m.chat.is_forum;
  if (m.is_topic_message && (!m.message_thread_id || (!direct && !forum))) return;
  const topic = m.is_topic_message ? m.message_thread_id : undefined;
  return {
    private: direct,
    chatId: String(m.chat.id),
    topicId: topic && (direct || topic !== 1) ? String(topic) : forum ? "general" : "root",
  };
}
export function label(value?: string) {
  return (
    value
      ?.replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .trim()
      .slice(0, 100) || undefined
  );
}
export function normalize(raw: unknown, bot: Bot["identity"]) {
  const parsed = message.safeParse(raw);
  if (!parsed.success) return;
  const m = parsed.data,
    where = location(m);
  if (
    !where ||
    m.from.is_bot ||
    m.is_automatic_forward ||
    (where.private && m.from.id !== m.chat.id)
  )
    return;
  const match = (s: string) => bot.usernames.some((u) => u.toLowerCase() === s.toLowerCase());
  let mention = false,
    addressedCommand = false;
  let command: "status" | "queue" | "stop" | "new" | "connect" | "start" | undefined,
    argument: string | undefined;
  for (const { offset, length, type } of m.entities) {
    if (offset + length > m.text.length) return;
    const value = m.text.slice(offset, offset + length);
    if (type === "mention" && value.startsWith("@") && match(value.slice(1))) mention = true;
    if (type !== "bot_command") continue;
    const parts = /^\/(\w+)(?:@(\w+))?$/.exec(value);
    if (!parts || (parts[2] && !match(parts[2]))) return;
    if (parts[2]) addressedCommand = true;
    const local = parts[1].toLowerCase();
    if (
      local === "connect" ||
      local === "start" ||
      local === "status" ||
      local === "queue" ||
      local === "stop" ||
      local === "new"
    ) {
      if (offset !== 0 || m.forward_origin || m.forward_date) return;
      command = local;
      if (command === "connect" || command === "start") {
        const payload = /^\s+([A-Za-z0-9_-]{1,64})\s*$/.exec(m.text.slice(length));
        if (!payload || (!where.private && !parts[2])) return;
        argument = payload[1];
      } else if (m.text.slice(length).trim()) return;
    }
  }
  if (!command && /^\s*\/(?:connect|start|status|queue|stop|new)\b/i.test(m.text)) return;
  const reply = m.reply_to_message;
  const target = reply && location(reply);
  const same = target && target.chatId === where.chatId && target.topicId === where.topicId;
  const senderId = String(m.from.id);
  return {
    ...where,
    senderId,
    sender:
      label([m.from.first_name, m.from.last_name].filter(Boolean).join(" ")) ??
      label(m.from.username) ??
      senderId,
    chatName: label(m.chat.title),
    topicName: same ? label(reply?.forum_topic_created?.name) : undefined,
    date: m.date,
    messageId: String(m.message_id),
    text: m.text,
    mention,
    addressedCommand,
    command,
    argument,
    replyId: same ? String(reply!.message_id) : undefined,
    replyBot: !!same && String(reply?.from?.id) === bot.id && !!reply?.from?.is_bot,
  };
}
export type Incoming = NonNullable<ReturnType<typeof normalize>>;
