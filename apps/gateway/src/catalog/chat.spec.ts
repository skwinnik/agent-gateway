import { expect, test } from "vite-plus/test";
import { resources, snapshot } from "../resources";
import { chatFixture, telegramAuditFixture } from "./chat";

test("chat scenarios use valid management snapshots", () => {
  for (const state of [
    "stopped",
    "running",
    "awaiting_permission",
    "failed",
    "outcome_unknown",
  ] as const) {
    expect(snapshot.parse(chatFixture(state)).turns[0].state).toBe(state);
  }
});

test("Telegram has no replies or deliveries while waiting for a fresh session", () => {
  const chat = snapshot.parse(chatFixture("awaiting_context", "telegram"));
  const audit = resources.telegramAudit.result.parse(telegramAuditFixture(chat));
  expect(chat.conversation.messages.map((message) => message.role)).toEqual(["user"]);
  expect(chat.turns[0].tools).toEqual([]);
  expect(audit.deliveries).toEqual([]);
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
  expect(chat.turns[0].tools.map((t) => t.position)).toEqual([2, 2]);
  expect(chat.conversation.messages.map((m) => m.role)).toEqual(["user", "assistant", "assistant"]);
  for (const last of ["sent", "pending", "unknown"] as const) {
    const data = resources.telegramAudit.result.parse(telegramAuditFixture(chat, last));
    expect(data.deliveries.map((d) => [d.kind, d.state])).toEqual([
      ["answer", "sent"],
      ["tools", "sent"],
      ["answer", last],
    ]);
  }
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
