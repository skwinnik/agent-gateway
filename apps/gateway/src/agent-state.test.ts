import { expect, test } from "vite-plus/test";
import { snapshot, pending, summary, envelope, ROOT, chat, stateBytes } from "./agent-state.ts";
import { reduceState } from "./agent-reducer.ts";
import type { Chat } from "./agent-state.ts";

// Independently written examples of the 11 pinned 0.3.0 type files, revision
// 47e5e83367002182b13cbd5acb6587790edda77a. Optional metadata is never authority.
const tool = {
  toolCallId: "tool-id",
  toolName: "tool",
  displayName: "Tool",
  invocationMessage: "Run",
  confirmed: "user-action",
};
const base = { id: "session-request", chat: "ahp-chat:/origin" };
const requests = [
  {
    ...base,
    kind: "chatInput",
    request: { id: "question-id", questions: [{ id: "q", kind: "text", message: "Question" }] },
  },
  {
    ...base,
    kind: "toolConfirmation",
    turnId: "turn",
    toolCall: { ...tool, status: "pending-confirmation" },
  },
  {
    ...base,
    kind: "toolConfirmation",
    turnId: "turn",
    toolCall: {
      ...tool,
      status: "pending-result-confirmation",
      success: true,
      pastTenseMessage: "Ran",
    },
  },
  {
    ...base,
    kind: "toolAuthentication",
    turnId: "turn",
    toolCall: {
      ...tool,
      status: "auth-required",
      contributor: { kind: "mcp", customizationId: "mcp" },
      auth: { reason: "required", resource: { resource: "https://synthetic.invalid" } },
    },
  },
  {
    ...base,
    kind: "toolClientExecution",
    turnId: "turn",
    clientId: "client",
    toolCall: { ...tool, status: "running", contributor: { kind: "client", clientId: "client" } },
  },
];
test.each(requests)("validates pending category and originating identities: $kind", (value) => {
  expect(pending(value)).toBe(true);
  expect(pending({ ...value, id: undefined })).toBe(false);
  expect(pending({ ...value, chat: "https://elsewhere" })).toBe(false);
  if (value.kind !== "chatInput") expect(pending({ ...value, turnId: undefined })).toBe(false);
});
test.each(["text", "number", "integer", "boolean", "single-select", "multi-select"])(
  "validates question union %s",
  (kind) => {
    const value = {
      ...base,
      kind: "chatInput",
      request: {
        id: "r",
        questions: [{ id: "q", message: "m", kind, options: [{ id: "o", label: "O" }] }],
      },
    };
    expect(pending(value)).toBe(true);
    expect(pending({ ...value, request: { id: "r", questions: [{ kind }] } })).toBe(false);
  },
);
test("rejects missing session/chat fields, invalid nested unions and contradictory defaults", () => {
  const state = {
    provider: "p",
    title: "s",
    status: 1,
    lifecycle: "ready",
    activeClients: [],
    chats: [],
  };
  expect(snapshot({ resource: "ahp-session:/s", fromSeq: 0, state })).toBeDefined();
  for (const field of ["provider", "title", "status", "lifecycle", "activeClients", "chats"])
    expect(
      snapshot({ resource: "ahp-session:/s", fromSeq: 0, state: { ...state, [field]: undefined } }),
    ).toBeUndefined();
  expect(
    snapshot({
      resource: "ahp-session:/s",
      fromSeq: 0,
      state: { ...state, defaultChat: "ahp-chat:/absent" },
    }),
  ).toBeUndefined();
  expect(
    snapshot({
      resource: "ahp-session:/s",
      fromSeq: 0,
      state: { ...state, inputNeeded: [{ ...base, kind: "future" }] },
    }),
  ).toBeUndefined();
  expect(
    snapshot({ resource: ROOT, fromSeq: 0, state: { agents: [], _meta: { opaque: true } } }),
  ).toBeDefined();
  expect(
    summary({
      resource: "ahp-session:/s",
      provider: "p",
      title: "t",
      status: 24,
      createdAt: "t",
      modifiedAt: "t",
      _meta: { future: true },
    }),
  ).toBe(true);
  expect(
    envelope({
      channel: ROOT,
      serverSeq: 1,
      action: { type: "root/agentsChanged", agents: [] },
      origin: { clientId: "c", clientSeq: 0 },
      rejectionReason: "rejected",
    }),
  ).toBe(true);
});
test("reduces response/tool lifecycle, exact terminal match and truncation", () => {
  let state: Chat = {
    resource: "ahp-chat:/c",
    title: "C",
    status: 1,
    modifiedAt: "now",
    turns: [],
  };
  const actions = [
    {
      type: "chat/turnStarted",
      turnId: "t",
      startedAt: "now",
      message: { text: "hello", origin: { kind: "user" } },
    },
    { type: "chat/responsePart", turnId: "t", part: { kind: "markdown", id: "p", content: "a" } },
    { type: "chat/delta", turnId: "t", partId: "p", content: "b" },
    {
      type: "chat/toolCallStart",
      turnId: "t",
      toolCallId: "tool",
      toolName: "test",
      displayName: "Test",
    },
    { type: "chat/toolCallReady", turnId: "t", toolCallId: "tool", invocationMessage: "run" },
    {
      type: "chat/toolCallConfirmed",
      turnId: "t",
      toolCallId: "tool",
      approved: true,
      confirmed: "user-action",
    },
    {
      type: "chat/toolCallComplete",
      turnId: "t",
      toolCallId: "tool",
      result: { success: true, pastTenseMessage: "ran" },
    },
  ];
  for (const a of actions) {
    const next = reduceState(state, a);
    const checked = snapshot({ resource: state.resource, state: next, fromSeq: 0 });
    expect(checked).toBeDefined();
    if (!checked || !("turns" in checked.state)) throw new Error("Invalid projection");
    const v = checked.state;
    if (!Array.isArray(v.turns)) throw new Error("Invalid turns");
    if (!chat(v)) throw new Error("Invalid chat");
    state = v;
  }
  expect(state.activeTurn?.responseParts[0]?.content).toBe("ab");
  const finished = reduceState(state, { type: "chat/turnComplete", turnId: "t", duration: 2 });
  expect(finished).toMatchObject({ turns: [{ id: "t", state: "complete" }] });
  expect(finished).not.toHaveProperty("activeTurn");
  expect(reduceState(state, { type: "chat/futureMutation" })).toBeUndefined();
  expect(reduceState(state, { type: "chat/truncated" })).toMatchObject({ turns: [] });
});

test.each([64, 65])("session chat count boundary %i", (count) => {
  const chats = Array.from({ length: count }, (_, i) => ({
    resource: `ahp-chat:/${i}`,
    title: "C",
    status: 1,
    modifiedAt: "now",
  }));
  const value = {
    resource: "ahp-session:/s",
    fromSeq: 0,
    state: { provider: "p", title: "S", status: 1, lifecycle: "ready", activeClients: [], chats },
  };
  expect(snapshot(value) !== undefined).toBe(count === 64);
});
test.each([256, 257])("pending request count boundary %i", (count) => {
  const value = {
    resource: "ahp-session:/s",
    fromSeq: 0,
    state: {
      provider: "p",
      title: "S",
      status: 1,
      lifecycle: "ready",
      activeClients: [],
      chats: [{ resource: base.chat, title: "C", status: 1, modifiedAt: "now" }],
      inputNeeded: Array.from({ length: count }, (_, i) => ({ ...requests[0], id: String(i) })),
    },
  };
  expect(snapshot(value) !== undefined).toBe(count === 256);
});

test("hostile optional discriminators are rejected without coercing untrusted objects", () => {
  const bad = { toString: null, valueOf: null };
  expect(() =>
    pending({
      ...base,
      kind: "chatInput",
      request: { id: "q", questions: [{ id: "q", message: "m", kind: bad }] },
    }),
  ).not.toThrow();
  expect(
    snapshot({
      resource: "ahp-session:/s",
      fromSeq: 0,
      state: { provider: "p", title: "s", status: 1, lifecycle: bad, activeClients: [], chats: [] },
    }),
  ).toBeUndefined();
});

test("accounting matches JSON bytes below its cap and stops before huge composite allocations", () => {
  const value = {
    text: 'quotes" and emoji 😀',
    array: [undefined, null, false, 1.25],
    absent: undefined,
  };
  expect(stateBytes(value)).toBe(Buffer.byteLength(JSON.stringify(value)));
  expect(stateBytes(Array(10000).fill("x".repeat(100000)))).toBe(8388609);
});

test("review P2: input replacement preserves drafts and completion records final answers", () => {
  const initial: Chat = {
    resource: "ahp-chat:/input",
    title: "Input",
    status: 8,
    modifiedAt: "now",
    turns: [],
    activeTurn: {
      id: "turn",
      startedAt: "now",
      message: { text: "hello", origin: { kind: "user" } },
      responseParts: [],
    },
  };
  const drafts = { q: { state: "draft", value: { kind: "text", value: "draft" } } };
  const first = reduceState(initial, {
    type: "chat/inputRequested",
    request: { id: "request", answers: drafts },
  });
  if (!first) throw new Error("Invalid first input");
  const replacement = reduceState(first, {
    type: "chat/inputRequested",
    request: { id: "request", message: "replacement" },
  });
  expect(replacement && chat(replacement) && replacement.activeTurn?.responseParts).toEqual([
    { kind: "inputRequest", request: { id: "request", message: "replacement", answers: drafts } },
  ]);
  if (!replacement) throw new Error("Invalid replacement");
  const answers = { q: { state: "submitted", value: { kind: "text", value: "final" } } };
  const completed = reduceState(replacement, {
    type: "chat/inputCompleted",
    requestId: "request",
    response: "accept",
    answers,
  });
  expect(completed && chat(completed) && completed.activeTurn?.responseParts).toEqual([
    {
      kind: "inputRequest",
      request: { id: "request", message: "replacement", answers },
      response: "accept",
    },
  ]);
});

test("review follow-up: delegated execution requires the matching client contributor", () => {
  const value = {
    ...base,
    kind: "toolClientExecution",
    turnId: "turn",
    clientId: "client",
    toolCall: { ...tool, status: "running", contributor: { kind: "client", clientId: "client" } },
  };
  expect(pending(value)).toBe(true);
  for (const contributor of [
    undefined,
    { kind: "client", clientId: "other" },
    { kind: "mcp", customizationId: "mcp" },
  ])
    expect(pending({ ...value, toolCall: { ...value.toolCall, contributor } })).toBe(false);
});

test("review regression: input drafts can change, clear and be explicitly replaced without changing resolved input", () => {
  const initial: Chat = {
    resource: "ahp-chat:/input",
    title: "Input",
    status: 8,
    modifiedAt: "now",
    turns: [],
    activeTurn: {
      id: "turn",
      startedAt: "now",
      message: { text: "hello", origin: { kind: "user" } },
      responseParts: [],
    },
  };
  let current = initial;
  const apply = (action: Record<string, unknown> & { type: string }): void => {
    const next = reduceState(current, action);
    if (!next || !chat(next)) throw new Error("Invalid input update");
    current = next;
  };
  const draft = { state: "draft", value: { kind: "text", value: "draft" } };
  apply({ type: "chat/inputRequested", request: { id: "request" } });
  apply({ type: "chat/inputAnswerChanged", requestId: "request", questionId: "q", answer: draft });
  expect(current.activeTurn?.responseParts[0]?.request).toEqual({
    id: "request",
    answers: { q: draft },
  });
  apply({ type: "chat/inputAnswerChanged", requestId: "request", questionId: "q" });
  expect(current.activeTurn?.responseParts[0]?.request).toEqual({ id: "request", answers: {} });
  apply({ type: "chat/inputRequested", request: { id: "request", answers: { q: draft } } });
  apply({ type: "chat/inputRequested", request: { id: "request", answers: {} } });
  expect(current.activeTurn?.responseParts).toHaveLength(1);
  expect(current.activeTurn?.responseParts[0]?.request).toEqual({ id: "request", answers: {} });
  for (const action of [
    {
      type: "chat/inputRequested",
      request: { id: "request", answers: { q: { state: "future" } } },
    },
    {
      type: "chat/inputAnswerChanged",
      requestId: "request",
      questionId: "q",
      answer: { state: "future" },
    },
    {
      type: "chat/inputCompleted",
      requestId: "request",
      response: "accept",
      answers: { q: { state: "future" } },
    },
  ])
    expect(reduceState(current, action)).toBeUndefined();
  apply({
    type: "chat/inputCompleted",
    requestId: "request",
    response: "accept",
    answers: { q: draft },
  });
  apply({ type: "chat/inputAnswerChanged", requestId: "request", questionId: "q" });
  expect(current.activeTurn?.responseParts[0]).toMatchObject({
    response: "accept",
    request: { answers: { q: draft } },
  });
  apply({ type: "chat/inputRequested", request: { id: "request" } });
  expect(current.activeTurn?.responseParts).toHaveLength(2);
  expect(initial.activeTurn?.responseParts).toEqual([]);
});
