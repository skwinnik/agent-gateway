import { afterEach, expect, test } from "vite-plus/test";
import { createHostObservation } from "./host-observation.ts";
import type { HostObservation } from "./host-observation.ts";
import { chat, session, summary } from "./observation.test-helper.ts";
import type { ObjectValue } from "./observation-types.ts";

// Expectations from pinned09 47e5e83367002182b13cbd5acb6587790edda77a:
// channels-chat-actions.ts truncation and input contracts, not upstream reducers.
const sources: HostObservation[] = [];
afterEach(() => sources.splice(0).forEach((source) => source.close()));
const message = { text: "Synthetic", origin: { kind: "user" } };
const draft = { state: "draft", value: { kind: "text", value: "draft" } };
const submitted = { state: "submitted", value: { kind: "text", value: "final" } };
const request = { id: "request", questions: [{ id: "q", kind: "text", message: "Question" }] };
function fixture(parts: readonly ObjectValue[] = []): HostObservation {
  const source = createHostObservation();
  sources.push(source);
  source.addSession(summary, session, [
    {
      ...chat,
      activeTurn: { id: "active", startedAt: summary.createdAt, message, responseParts: parts },
    },
  ]);
  return source;
}
function parts(source: HostObservation): unknown {
  return source.snapshot(chat.resource)?.state.activeTurn;
}
function unchanged(source: HostObservation, action: ObjectValue): void {
  const before = source.snapshot(chat.resource);
  const sequence = source.sequence();
  const events: unknown[] = [];
  const detach = source.listen((event) => events.push(event));
  try {
    expect(() => source.dispatch(chat.resource, action)).toThrow();
    expect(source.snapshot(chat.resource)).toEqual(before);
    expect(source.sequence()).toBe(sequence);
    expect(events).toEqual([]);
  } finally {
    detach();
  }
}

test.each([
  { turnId: "a", retained: ["a"] },
  { turnId: "b", retained: ["a", "b"] },
  { turnId: "c", retained: ["a", "b", "c"] },
  { turnId: undefined, retained: [] },
])(
  "truncation retains the named boundary $turnId and drops active work",
  ({ turnId, retained }) => {
    const source = createHostObservation();
    sources.push(source);
    source.addSession(summary, session, [chat]);
    for (const id of ["a", "b", "c", "active"]) {
      source.dispatch(chat.resource, {
        type: "chat/turnStarted",
        turnId: id,
        startedAt: summary.createdAt,
        message,
      });
      if (id !== "active")
        source.dispatch(chat.resource, { type: "chat/turnComplete", turnId: id, duration: 1 });
    }
    source.dispatch(chat.resource, {
      type: "chat/truncated",
      ...(turnId === undefined ? {} : { turnId }),
    });
    expect(source.snapshot(chat.resource)?.state).toMatchObject({
      turns: retained.map((id) => ({ id })),
      status: 1,
    });
    expect(source.snapshot(chat.resource)?.state.activeTurn).toBeUndefined();
  },
);

test.each(["missing", "active", "", null, 2])(
  "invalid truncation target %s is atomic",
  (turnId) => {
    unchanged(fixture(), { type: "chat/truncated", turnId });
  },
);

test("input replacement preserves drafts, position and resolved requests without duplication", () => {
  const resolved = {
    kind: "inputRequest",
    request: { ...request, answers: { q: submitted } },
    response: "accept",
  };
  const source = fixture([
    resolved,
    { kind: "markdown", id: "text", content: "keep" },
    {
      kind: "inputRequest",
      request: { ...request, answers: { q: draft } },
    },
  ]);
  for (let i = 0; i < 3; i++)
    source.dispatch(chat.resource, {
      type: "chat/inputRequested",
      request: { ...request, message: "Replacement" },
    });
  expect(parts(source)).toMatchObject({
    responseParts: [
      resolved,
      { id: "text" },
      {
        kind: "inputRequest",
        request: { ...request, message: "Replacement", answers: { q: draft } },
      },
    ],
  });
  expect(source.snapshot(chat.resource)?.state.status).toBe(24);
});

test.each([{}, { q: submitted }])("request answers replace drafts explicitly: %j", (answers) => {
  const source = fixture([
    { kind: "inputRequest", request: { ...request, answers: { q: draft } } },
  ]);
  source.dispatch(chat.resource, { type: "chat/inputRequested", request: { ...request, answers } });
  expect(parts(source)).toMatchObject({
    responseParts: [{ kind: "inputRequest", request: { ...request, answers } }],
  });
  expect(parts(source)).toEqual({
    id: "active",
    startedAt: summary.createdAt,
    message,
    responseParts: [{ kind: "inputRequest", request: { ...request, answers } }],
  });
});

test("new requests retain supplied answers and do not replace resolved same-ID parts", () => {
  const resolved = { kind: "inputRequest", request, response: "cancel" };
  const source = fixture([resolved]);
  source.dispatch(chat.resource, {
    type: "chat/inputRequested",
    request: { ...request, answers: { q: draft } },
  });
  expect(parts(source)).toMatchObject({
    responseParts: [
      resolved,
      { kind: "inputRequest", request: { ...request, answers: { q: draft } } },
    ],
  });
});

test.each(["accept", "decline", "cancel"])(
  "completion %s replaces final answers only on the unresolved request",
  (response) => {
    const resolved = {
      kind: "inputRequest",
      request: { ...request, answers: { q: draft } },
      response: "cancel",
    };
    const source = fixture([
      resolved,
      { kind: "inputRequest", request: { ...request, answers: { q: draft } } },
    ]);
    source.dispatch(chat.resource, {
      type: "chat/inputCompleted",
      requestId: request.id,
      response,
      answers: { q: submitted },
    });
    expect(parts(source)).toMatchObject({
      responseParts: [
        resolved,
        {
          kind: "inputRequest",
          request: { ...request, answers: { q: submitted } },
          response,
        },
      ],
    });
    expect(source.snapshot(chat.resource)?.state.status).toBe(8);
  },
);

test.each([undefined, {}])(
  "completion preserves omitted answers and honors empty replacement: %j",
  (answers) => {
    const source = fixture([
      { kind: "inputRequest", request: { ...request, answers: { q: draft } } },
    ]);
    source.dispatch(chat.resource, {
      type: "chat/inputCompleted",
      requestId: request.id,
      response: "accept",
      ...(answers === undefined ? {} : { answers }),
    });
    expect(parts(source)).toEqual({
      id: "active",
      startedAt: summary.createdAt,
      message,
      responseParts: [
        {
          kind: "inputRequest",
          request: { ...request, answers: answers ?? { q: draft } },
          response: "accept",
        },
      ],
    });
  },
);

test("draft updates, skipped answers and omitted-answer removal preserve other questions", () => {
  const source = fixture([
    { kind: "inputRequest", request: { ...request, answers: { other: submitted } } },
  ]);
  for (const answer of [
    draft,
    submitted,
    { state: "skipped", freeformValues: ["later"] },
    undefined,
  ]) {
    source.dispatch(chat.resource, {
      type: "chat/inputAnswerChanged",
      requestId: request.id,
      questionId: "q",
      ...(answer === undefined ? {} : { answer }),
    });
    expect(parts(source)).toEqual({
      id: "active",
      startedAt: summary.createdAt,
      message,
      responseParts: [
        {
          kind: "inputRequest",
          request: {
            ...request,
            answers: { other: submitted, ...(answer === undefined ? {} : { q: answer }) },
          },
        },
      ],
    });
  }
});

test.each([
  { type: "chat/inputRequested", request: { ...request, answers: { q: { state: "unknown" } } } },
  {
    type: "chat/inputCompleted",
    requestId: "request",
    response: "accept",
    answers: { q: { state: "draft", value: { kind: "number", value: "bad" } } },
  },
  { type: "chat/inputCompleted", requestId: "missing", response: "accept" },
  { type: "chat/inputCompleted", requestId: "request", response: "unknown" },
  { type: "chat/inputAnswerChanged", requestId: "missing", questionId: "q", answer: draft },
  { type: "chat/inputAnswerChanged", requestId: "request", questionId: "", answer: draft },
  { type: "chat/inputAnswerChanged", requestId: "request", questionId: "q", answer: null },
])("invalid input action is atomic: %j", (action) => {
  unchanged(fixture([{ kind: "inputRequest", request }]), action);
});

test.each(["chat/inputCompleted", "chat/inputAnswerChanged"])(
  "%s cannot mutate a resolved request or an absent active turn",
  (type) => {
    const action = {
      type,
      requestId: request.id,
      questionId: "q",
      answer: draft,
      response: "accept",
    };
    unchanged(fixture([{ kind: "inputRequest", request, response: "accept" }]), action);
    const source = fixture();
    source.dispatch(chat.resource, { type: "chat/turnComplete", turnId: "active", duration: 1 });
    unchanged(source, action);
  },
);
