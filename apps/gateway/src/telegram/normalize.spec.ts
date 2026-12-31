import { expect, it } from "vite-plus/test";
import { normalize } from "./normalize";
const bot = {
  id: "3",
  usernames: ["This_Bot", "Alias"],
  privacy: true,
  privateTopics: false,
  canJoin: true,
};
const chat = { id: -1, type: "supergroup", is_forum: true };
const input = {
  chat,
  from: { id: 5, is_bot: false, first_name: "Impostor" },
  date: 1,
  message_id: 7,
  text: "hi",
};
const parse = (values: object) => normalize({ ...input, ...values }, bot);
it("uses real topic flags and same-location immediate replies", () => {
  const reply = { ...input, from: { id: 3, is_bot: true }, message_thread_id: 22 };
  expect(parse({ message_thread_id: 22, reply_to_message: reply })).toMatchObject({
    topicId: "general",
    replyBot: true,
    replyId: "7",
  });
  for (const id of [-1, -2])
    expect(
      parse({
        chat: { ...chat, id },
        message_thread_id: 22,
        is_topic_message: true,
        reply_to_message: reply,
      }),
    ).toMatchObject({ chatId: String(id), topicId: "22", replyBot: false, replyId: undefined });
  expect(
    parse({ chat: { id: 5, type: "private" }, is_topic_message: true, message_thread_id: 1 })
      ?.topicId,
  ).toBe("1");
  expect(parse({ is_topic_message: true })).toBeUndefined();
});
it("only trusts current human Telegram identities", () => {
  expect(parse({ forward_origin: { sender_user: { id: 3 } } })).toMatchObject({
    senderId: "5",
    text: "hi",
  });
  for (const bad of [
    { from: undefined },
    { sender_chat: chat },
    { from: { id: 5, is_bot: true } },
    { guest_query_id: "x" },
    { business_connection_id: "a" },
    { chat: { id: -1, type: "channel" } },
    { text: undefined },
    { text: "/connect secret" },
    { text: "/new", forward_origin: {}, entities: [{ type: "bot_command", offset: 0, length: 4 }] },
  ])
    expect(parse(bad)).toBeUndefined();
  for (const field of ["edited_message", "channel_post", "message_reaction"])
    expect(normalize({ [field]: input }, bot)).toBeUndefined();
});
it("uses UTF-16 offsets, exact aliases and distinct command entities", () => {
  for (const [name, mention] of [
    ["@ThIs_bot", true],
    ["@ALIAS", true],
    ["@This_bot2", false],
  ] as const)
    expect(
      parse({ text: "😉 " + name, entities: [{ type: "mention", offset: 3, length: name.length }] })
        ?.mention,
    ).toBe(mention);
  expect(
    parse({ text: "@Alias", entities: [{ type: "code", offset: 0, length: 6 }] })?.mention,
  ).toBe(false);
  for (const text of ["/check@Alias", "/check", "/status", "/queue@This_bot", "/stop@other"]) {
    const m = parse({ text, entities: [{ type: "bot_command", offset: 0, length: text.length }] });
    if (text.endsWith("@other")) expect(m).toBeUndefined();
    else expect(m).toMatchObject({ addressedCommand: text.includes("@"), mention: false });
  }
});

it("keeps General distinct from a reply in a threadless group and a private thread", () => {
  const thread = { message_thread_id: 1, is_topic_message: true };
  expect(parse(thread)?.topicId).toBe("general");
  expect(parse({ chat: { id: -1, type: "group" }, message_thread_id: 1 })?.topicId).toBe("root");
  expect(parse({ chat: { id: -1, type: "group" }, ...thread })).toBeUndefined();
  expect(parse({ chat: { id: 5, type: "private" }, ...thread })?.topicId).toBe("1");
});
