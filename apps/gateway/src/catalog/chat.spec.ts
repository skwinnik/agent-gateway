import { expect, test } from "vite-plus/test";
import { resources, snapshot } from "../resources";
import { chatFixture, telegramAuditFixture } from "./chat";

test("chat scenarios use valid management snapshots", () => {
  for (const state of ["stopped", "running", "awaiting_permission", "failed"] as const) {
    expect(snapshot.parse(chatFixture(state)).turns[0].state).toBe(state);
  }
});

test("read-only Telegram history links the author and reply to the displayed message", () => {
  const chat = snapshot.parse(chatFixture("stopped", "telegram"));
  const audit = resources.telegramAudit.result.parse(telegramAuditFixture(chat));
  expect(chat.conversation).toMatchObject({
    source: "telegram",
    status: "read-only",
    canSend: false,
    readOnlyReason: null,
  });
  expect(audit.conversationId).toBe(chat.conversationId);
  const [message] = chat.conversation.messages;
  expect(audit.inputs[0]).toMatchObject({
    messageId: message.messageId,
    text: message.text,
    requestId: chat.turns[0].requestId,
    sender: "Anna",
  });
  expect(audit.deliveries[0]).toMatchObject({
    kind: "answer",
    state: "sent",
    requestId: audit.inputs[0].requestId,
  });
});
