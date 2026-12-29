import { expect, test } from "vite-plus/test";
import {
  isChat,
  isInputRequest,
  isPart,
  isPending,
  isRoot,
  isSession,
  isSummary,
} from "./observation-types.ts";
import { chat, session, summary } from "./observation.test-helper.ts";
// Compatibility fixtures independently transcribed from the 11 local pinned files,
// revision 47e5e83367002182b13cbd5acb6587790edda77a; never imported from another app.
const tool = {
  toolCallId: "tool",
  toolName: "local",
  displayName: "Local",
  invocationMessage: { markdown: "Synthetic" },
};
const post = { ...tool, confirmed: "not-needed" };
const base = { id: "pending", chat: chat.resource, turnId: "turn" };
test.each([
  { state: "draft", value: { kind: "text", value: "" } },
  { state: "submitted", value: { kind: "number", value: -1.5 } },
  { state: "submitted", value: { kind: "boolean", value: false } },
  { state: "draft", value: { kind: "selected", value: "option", freeformValues: ["other"] } },
  { state: "submitted", value: { kind: "selected-many", value: ["option"], freeformValues: [] } },
  { state: "skipped", freeformValues: ["later"] },
])("pinned input answer accepts $state / $value.kind", (answer) => {
  const request = { id: "request", answers: { question: answer } };
  expect(isInputRequest(request)).toBe(true);
  expect(isPart({ kind: "inputRequest", request, response: "accept" })).toBe(true);
  expect(isPart({ kind: "inputRequest", request, response: "unknown" })).toBe(false);
});
test.each([
  null,
  { state: "unknown" },
  { state: "draft" },
  { state: "submitted", value: { kind: "number", value: Infinity } },
  { state: "draft", value: { kind: "number", value: "1" } },
  { state: "submitted", value: { kind: "boolean", value: "true" } },
  { state: "draft", value: { kind: "text", value: 1 } },
  { state: "draft", value: { kind: "selected", value: [] } },
  { state: "draft", value: { kind: "selected-many", value: [1] } },
  { state: "draft", value: { kind: "selected", value: "option", freeformValues: [1] } },
  { state: "skipped", freeformValues: "later" },
])("malformed input answer is rejected: %j", (answer) => {
  expect(isInputRequest({ id: "request", answers: { question: answer } })).toBe(false);
});
const pending = [
  {
    id: "question",
    chat: chat.resource,
    kind: "chatInput",
    request: { id: "request", questions: [{ id: "q", kind: "text", message: "Question" }] },
  },
  { ...base, kind: "toolConfirmation", toolCall: { ...tool, status: "pending-confirmation" } },
  {
    ...base,
    kind: "toolConfirmation",
    toolCall: {
      ...post,
      status: "pending-result-confirmation",
      success: true,
      pastTenseMessage: "Done",
    },
  },
  {
    ...base,
    kind: "toolAuthentication",
    toolCall: {
      ...post,
      status: "auth-required",
      contributor: { kind: "mcp", customizationId: "server" },
      auth: { reason: "required", resource: { resource: "https://synthetic.invalid" } },
    },
  },
  {
    ...base,
    kind: "toolClientExecution",
    clientId: "client",
    toolCall: { ...post, status: "running" },
  },
];
test.each(pending)("pending variant preserves exact IDs: $kind / $toolCall.status", (request) => {
  expect(isPending(request)).toBe(true);
  expect(isSession({ ...session, inputNeeded: [request] })).toBe(true);
  expect(isPending({ ...request, id: undefined })).toBe(false);
  expect(isPending({ ...request, chat: undefined })).toBe(false);
  expect(isPending({ ...request, kind: "unknown" })).toBe(false);
});
test("required fields and nested unions are validated, optional metadata and defaults stay compatible", () => {
  expect(
    isRoot({
      agents: [
        {
          provider: "local",
          displayName: "Local",
          description: "",
          models: [],
          capabilities: { multipleChats: {} },
          _meta: { arbitrary: true },
        },
      ],
    }),
  ).toBe(true);
  expect(isRoot({ agents: [{ provider: "local", displayName: "Local", models: [] }] })).toBe(false);
  expect(
    isRoot({
      agents: [
        {
          provider: "local",
          displayName: "Local",
          description: "",
          models: [{ id: "m", name: "M" }],
        },
      ],
    }),
  ).toBe(false);
  expect(isChat(chat)).toBe(true); // Omitted interactivity has standard full semantics.
  expect(isChat({ ...chat, interactivity: "read-only" })).toBe(true);
  expect(isChat({ ...chat, interactivity: "hidden" })).toBe(true);
  expect(isChat({ ...chat, interactivity: "editable" })).toBe(false);
  expect(
    isSummary({ ...summary, chats: [{ resource: chat.resource, title: "unknown activity" }] }),
  ).toBe(true);
  for (const key of ["resource", "provider", "title", "status", "createdAt", "modifiedAt"])
    expect(isSummary({ ...summary, [key]: undefined })).toBe(false);
  for (const key of ["provider", "title", "status", "lifecycle", "activeClients", "chats"])
    expect(isSession({ ...session, [key]: undefined })).toBe(false);
  for (const key of ["resource", "title", "status", "modifiedAt", "turns"])
    expect(isChat({ ...chat, [key]: undefined })).toBe(false);
  expect(isSession({ ...session, defaultChat: "ahp-chat:/missing" })).toBe(false);
  expect(
    isSession({ ...session, inputNeeded: [{ ...pending[0], chat: "ahp-chat:/missing" }] }),
  ).toBe(false);
  for (const request of pending.slice(1))
    expect(isPending({ ...request, turnId: undefined })).toBe(false);
  expect(isPending({ ...pending[4], clientId: undefined })).toBe(false);
  expect(
    isPending({
      ...pending[0],
      request: { id: "q", questions: [{ id: "q", kind: "single-select", message: "Choose" }] },
    }),
  ).toBe(false);
});
