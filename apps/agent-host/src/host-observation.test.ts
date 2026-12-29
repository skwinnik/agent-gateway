import { afterEach, expect, test, vi } from "vite-plus/test";
import { createHostObservation } from "./host-observation.ts";
import { createRootProtocol } from "./tunnel-protocol.ts";

afterEach(() => vi.useRealTimers());
const root = "ahp-root://";
const call = (method: string, params: unknown) =>
  JSON.stringify({ jsonrpc: "2.0", id: method, method, params });
const init = call("initialize", {
  channel: root,
  clientId: "local",
  protocolVersions: ["0.3.0"],
  initialSubscriptions: [root],
});
import { summary, session, chat } from "./observation.test-helper.ts";

test("process source retains live progress across snapshot reconnect without execution ownership", () => {
  const source = createHostObservation();
  source.addSession(summary, session, [chat]);
  const sent: unknown[] = [];
  const protocol = createRootProtocol(source, (message) => sent.push(message));
  expect(protocol.receive(init)).toMatchObject({ initialized: true });
  expect(protocol.receive(call("listSessions", { channel: root, limit: 100 }))).toMatchObject({
    response: { result: { items: [summary] } },
  });
  expect(
    protocol.receive(call("subscribe", { channel: chat.resource, view: { turns: 0 } })),
  ).toMatchObject({ response: { result: { snapshot: { resource: chat.resource } } } });
  source.dispatch(chat.resource, {
    type: "chat/turnStarted",
    turnId: "job",
    startedAt: summary.createdAt,
    message: { text: "local", origin: { kind: "user" } },
  });
  source.dispatch(chat.resource, {
    type: "chat/responsePart",
    turnId: "job",
    part: { kind: "markdown", id: "text", content: "partial" },
  });
  expect(sent).toHaveLength(2);
  protocol.close();
  source.dispatch(chat.resource, {
    type: "chat/delta",
    turnId: "job",
    partId: "text",
    content: " offline",
  });
  const recovered = createRootProtocol(source);
  expect(
    recovered.receive(
      call("reconnect", {
        channel: root,
        clientId: "local",
        lastSeenServerSeq: 0,
        subscriptions: [root, chat.resource],
      }),
    ),
  ).toMatchObject({
    initialized: true,
    response: {
      result: {
        type: "snapshot",
        snapshots: [
          expect.anything(),
          {
            resource: chat.resource,
            state: { activeTurn: { responseParts: [{ content: "partial offline" }] } },
          },
        ],
      },
    },
  });
  recovered.close();
  source.close();
});

test("empty source discovery and missing resources use standard errors", () => {
  const protocol = createRootProtocol();
  protocol.receive(init);
  expect(protocol.receive(call("listSessions", { channel: root }))).toMatchObject({
    response: { result: { items: [] } },
  });
  expect(protocol.receive(call("subscribe", { channel: chat.resource }))).toMatchObject({
    response: { error: { code: -32008 } },
  });
  protocol.close();
});

test("source copies owner inputs, bounds membership/pending and never advances on rejected mutations", () => {
  const source = createHostObservation();
  const input = { ...chat };
  source.addSession(summary, session, [input]);
  input.title = "mutated";
  expect(source.snapshot(chat.resource)?.state.title).toBe("Work");
  const seq = source.sequence();
  expect(() => source.dispatch(chat.resource, { type: "chat/unknown" })).toThrow();
  expect(() =>
    source.addSession({ ...summary, resource: "ahp-session:/two" }, session, [chat]),
  ).toThrow();
  expect(source.sequence()).toBe(seq);
  const pending = Array.from({ length: 256 }, (_, i) => ({
    id: String(i),
    chat: chat.resource,
    kind: "chatInput",
    request: { id: String(i) },
  }));
  const second = createHostObservation();
  second.addSession(summary, { ...session, inputNeeded: pending }, [chat]);
  expect(() =>
    second.dispatch(summary.resource, {
      type: "session/inputNeededSet",
      request: {
        id: "overflow",
        chat: chat.resource,
        kind: "chatInput",
        request: { id: "overflow" },
      },
    }),
  ).toThrow();
  expect(second.snapshot(summary.resource)?.state.inputNeeded).toHaveLength(256);
  const tooMany = Array.from({ length: 65 }, (_, i) => ({ ...chat, resource: `ahp-chat:/${i}` }));
  expect(() =>
    createHostObservation().addSession(summary, { ...session, chats: tooMany }, tooMany),
  ).toThrow();
  source.close();
  second.close();
  expect(() => source.snapshot(root)).toThrow();
});

test("catalogue walks are stable, opaque, connection-local, single-use and expire", () => {
  const source = createHostObservation();
  source.addSession(summary, session, [chat]);
  source.addSession({ ...summary, resource: "ahp-session:/two" }, { ...session, chats: [] }, []);
  const protocol = createRootProtocol(source);
  protocol.receive(init);
  const first = protocol.receive(call("listSessions", { channel: root, limit: 1 }));
  const result = first.response?.result;
  if (
    typeof result !== "object" ||
    result === null ||
    !("nextCursor" in result) ||
    typeof result.nextCursor !== "string"
  )
    throw new Error("Missing cursor");
  source.patchSummary("ahp-session:/two", {
    title: "New",
    provider: "ignored",
    createdAt: "ignored",
  });
  expect(
    protocol.receive(call("listSessions", { channel: root, limit: 1, cursor: result.nextCursor })),
  ).toMatchObject({ response: { result: { items: [{ title: "Local", provider: "fixture" }] } } });
  expect(
    protocol.receive(call("listSessions", { channel: root, cursor: result.nextCursor })),
  ).toMatchObject({ response: { error: { code: -32602 } } });
  const other = createRootProtocol(source);
  other.receive(init);
  expect(
    other.receive(call("listSessions", { channel: root, cursor: result.nextCursor })),
  ).toMatchObject({ response: { error: { code: -32602 } } });
  protocol.close();
  other.close();
  source.close();
});

test("recovery omits removed resources, rejects future sequences, expires and is lost on source restart", () => {
  let now = 0;
  const source = createHostObservation(() => now);
  source.addSession(summary, session, [chat]);
  const first = createRootProtocol(source);
  first.receive(init);
  first.close();
  source.removeSession(summary.resource);
  const recovered = createRootProtocol(source);
  expect(
    recovered.receive(
      call("reconnect", {
        channel: root,
        clientId: "local",
        lastSeenServerSeq: 0,
        subscriptions: [root, summary.resource, chat.resource],
      }),
    ),
  ).toMatchObject({
    initialized: true,
    response: { result: { type: "snapshot", snapshots: [{ resource: root }] } },
  });
  recovered.close();
  const future = createRootProtocol(source);
  expect(
    future.receive(
      call("reconnect", {
        channel: root,
        clientId: "local",
        lastSeenServerSeq: 999,
        subscriptions: [root],
      }),
    ),
  ).toMatchObject({ response: { error: { code: -32600 } } });
  future.close();
  now = 300_000;
  const expired = createRootProtocol(source);
  expect(
    expired.receive(
      call("reconnect", {
        channel: root,
        clientId: "local",
        lastSeenServerSeq: 0,
        subscriptions: [root],
      }),
    ),
  ).toMatchObject({ response: { error: { code: -32600 } } });
  expired.close();
  source.close();
  const restarted = createRootProtocol();
  expect(
    restarted.receive(
      call("reconnect", {
        channel: root,
        clientId: "local",
        lastSeenServerSeq: 0,
        subscriptions: [root],
      }),
    ),
  ).toMatchObject({ response: { error: { code: -32600 } } });
  expect(restarted.receive(init)).toMatchObject({
    initialized: true,
    response: { result: { serverSeq: 0 } },
  });
  restarted.close();
});

test("snapshot recovery above 1 MiB returns bounded error and fresh per-resource fallback works", () => {
  const source = createHostObservation();
  const large = { ...chat, _meta: { synthetic: "x".repeat(550_000) } };
  source.addSession(summary, session, [large]);
  source.addSession(
    { ...summary, resource: "ahp-session:/two" },
    { ...session, chats: [{ ...chat, resource: "ahp-chat:/two" }] },
    [{ ...large, resource: "ahp-chat:/two" }],
  );
  const first = createRootProtocol(source);
  first.receive(init);
  first.close();
  const recovered = createRootProtocol(source);
  expect(
    recovered.receive(
      call("reconnect", {
        channel: root,
        clientId: "local",
        lastSeenServerSeq: 0,
        subscriptions: [root, chat.resource, "ahp-chat:/two"],
      }),
    ),
  ).toMatchObject({ response: { error: { code: -32603 } } });
  recovered.close();
  const fresh = createRootProtocol(source);
  expect(fresh.receive(init)).toMatchObject({ initialized: true });
  for (const channel of [chat.resource, "ahp-chat:/two"])
    expect(fresh.receive(call("subscribe", { channel }))).toMatchObject({
      response: { result: { snapshot: { resource: channel } } },
    });
  fresh.close();
  source.close();
});

test("subscription capacity, notification-only detach and stale queued actions respect incarnations", () => {
  const source = createHostObservation();
  for (let i = 0; i < 128; i++)
    source.addSession({ ...summary, resource: `ahp-session:/${i}` }, { ...session, chats: [] }, []);
  const sends: { message: unknown; valid: () => boolean }[] = [];
  const protocol = createRootProtocol(source, (message, valid) => sends.push({ message, valid }));
  protocol.receive(init);
  for (let i = 0; i < 127; i++)
    expect(protocol.receive(call("subscribe", { channel: `ahp-session:/${i}` }))).toMatchObject({
      response: { result: { snapshot: { resource: `ahp-session:/${i}` } } },
    });
  expect(protocol.receive(call("subscribe", { channel: "ahp-session:/127" }))).toMatchObject({
    response: { error: { code: -32603 } },
  });
  source.dispatch("ahp-session:/0", { type: "session/titleChanged", title: "Changed" });
  expect(sends[0].valid()).toBe(true);
  protocol.receive(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "unsubscribe",
      params: { channel: "ahp-session:/0" },
    }),
  );
  expect(sends[0].valid()).toBe(false);
  expect(protocol.receive(call("subscribe", { channel: "ahp-session:/127" }))).toMatchObject({
    response: { result: { snapshot: { resource: "ahp-session:/127" } } },
  });
  source.removeSession("ahp-session:/1");
  expect(sends.at(-1)?.message).toMatchObject({ method: "root/sessionRemoved" });
  protocol.close();
  source.close();
});

test("root capabilities, chat membership, pending/tool transitions and terminal matching stay ordered", () => {
  const source = createHostObservation();
  source.addSession(summary, session, [chat]);
  const events: unknown[] = [];
  const detach = source.listen((event) => events.push(event));
  source.setRoot({
    agents: [
      {
        provider: "fixture",
        displayName: "Local",
        description: "",
        models: [],
        capabilities: { multipleChats: {} },
      },
    ],
  });
  source.addChat(
    summary.resource,
    { ...chat, resource: "ahp-chat:/other" },
    { ...chat, resource: "ahp-chat:/other" },
  );
  source.dispatch(summary.resource, {
    type: "session/defaultChatChanged",
    defaultChat: "ahp-chat:/other",
  });
  source.dispatch(chat.resource, {
    type: "chat/turnStarted",
    turnId: "job",
    startedAt: summary.createdAt,
    message: { text: "synthetic", origin: { kind: "user" } },
  });
  source.dispatch(chat.resource, {
    type: "chat/toolCallStart",
    turnId: "job",
    toolCallId: "tool",
    toolName: "local",
    displayName: "Local",
  });
  source.dispatch(chat.resource, {
    type: "chat/toolCallReady",
    turnId: "job",
    toolCallId: "tool",
    invocationMessage: "Waiting",
  });
  source.dispatch(summary.resource, {
    type: "session/inputNeededSet",
    request: {
      kind: "toolConfirmation",
      id: "approval",
      chat: chat.resource,
      turnId: "job",
      toolCall: {
        toolCallId: "tool",
        toolName: "local",
        displayName: "Local",
        status: "pending-confirmation",
        invocationMessage: "Waiting",
      },
    },
  });
  source.dispatch(chat.resource, {
    type: "chat/toolCallConfirmed",
    turnId: "job",
    toolCallId: "tool",
    approved: true,
    confirmed: "user-action",
  });
  source.dispatch(summary.resource, { type: "session/inputNeededRemoved", id: "approval" });
  source.dispatch(chat.resource, {
    type: "chat/toolCallComplete",
    turnId: "job",
    toolCallId: "tool",
    result: { success: true, pastTenseMessage: "Completed" },
    requiresResultConfirmation: true,
  });
  source.dispatch(chat.resource, {
    type: "chat/toolCallResultConfirmed",
    turnId: "job",
    toolCallId: "tool",
    approved: true,
  });
  const before = source.sequence();
  source.dispatch(chat.resource, { type: "chat/turnComplete", turnId: "other", duration: 1 });
  expect(source.sequence()).toBe(before);
  source.dispatch(chat.resource, { type: "chat/turnComplete", turnId: "job", duration: 1 });
  expect(source.snapshot(chat.resource)?.state.activeTurn).toBeUndefined();
  expect(source.snapshot(chat.resource)?.state.turns).toMatchObject([
    { id: "job", state: "complete", responseParts: [{ toolCall: { status: "completed" } }] },
  ]);
  source.dispatch(summary.resource, { type: "session/chatRemoved", chat: "ahp-chat:/other" });
  expect(source.snapshot("ahp-chat:/other")).toBeUndefined();
  expect(source.snapshot(summary.resource)?.state.defaultChat).toBeUndefined();
  expect(
    events.filter(
      (event) =>
        typeof event === "object" &&
        event !== null &&
        "method" in event &&
        event.method === "action",
    ),
  ).toHaveLength(19);
  detach();
  source.close();
});

test("1024 sessions and 8 MiB aggregate include a retained catalogue and reject atomically", () => {
  const source = createHostObservation();
  for (let i = 0; i < 1024; i++)
    source.addSession({ ...summary, resource: `ahp-session:/${i}` }, { ...session, chats: [] }, []);
  expect(source.catalogue()).toHaveLength(1024);
  const sequence = source.sequence();
  expect(() =>
    source.addSession(
      { ...summary, resource: "ahp-session:/overflow" },
      { ...session, chats: [] },
      [],
    ),
  ).toThrow();
  expect(source.sequence()).toBe(sequence);
  source.close();
  const bytes = createHostObservation();
  bytes.setRoot({ agents: [], _meta: { synthetic: "x".repeat(7_500_000) } });
  const release = bytes.retain(800_000);
  expect(() =>
    bytes.addSession(
      { ...summary, _meta: { synthetic: "x".repeat(100_000) } },
      { ...session, chats: [] },
      [],
    ),
  ).toThrow();
  expect(bytes.catalogue()).toEqual([]);
  release();
  release();
  bytes.addSession(
    { ...summary, _meta: { synthetic: "x".repeat(100_000) } },
    { ...session, chats: [] },
    [],
  );
  expect(bytes.catalogue()).toHaveLength(1);
  bytes.close();
});

test("pagination expires at its strict deadline and closing releases captured bytes", () => {
  vi.useFakeTimers();
  const source = createHostObservation();
  for (let i = 0; i < 2; i++)
    source.addSession(
      { ...summary, resource: `ahp-session:/${i}`, _meta: { synthetic: "x".repeat(1_000_000) } },
      { ...session, chats: [] },
      [],
    );
  const protocol = createRootProtocol(source);
  protocol.receive(init);
  const result = protocol.receive(call("listSessions", { channel: root, limit: 1 })).response
    ?.result;
  if (typeof result !== "object" || result === null || !("nextCursor" in result))
    throw new Error("Missing cursor");
  vi.setSystemTime(Date.now() + 30_000);
  expect(
    protocol.receive(call("listSessions", { channel: root, cursor: result.nextCursor })),
  ).toMatchObject({ response: { error: { code: -32602 } } });
  protocol.receive(call("listSessions", { channel: root, limit: 1 }));
  expect(() =>
    source.setRoot({ agents: [], _meta: { synthetic: "x".repeat(5_000_000) } }),
  ).toThrow();
  protocol.close();
  expect(() =>
    source.setRoot({ agents: [], _meta: { synthetic: "x".repeat(5_000_000) } }),
  ).not.toThrow();
  source.close();
});

test("non-default activity propagates to full membership and optional compact catalogue", () => {
  for (const compact of [false, true]) {
    const source = createHostObservation();
    const idle = { ...chat, resource: "ahp-chat:/idle" };
    source.addSession(
      { ...summary, ...(compact ? { chats: [idle, chat] } : {}), defaultChat: idle.resource },
      { ...session, chats: [idle, chat], defaultChat: idle.resource },
      [idle, chat],
    );
    source.dispatch(chat.resource, {
      type: "chat/turnStarted",
      turnId: "job",
      startedAt: summary.createdAt,
      message: { text: "work", origin: { kind: "user" } },
    });
    expect(source.snapshot(summary.resource)?.state).toMatchObject({
      status: 1,
      chats: [{ status: 1 }, { resource: chat.resource, status: 8 }],
    });
    expect(source.catalogue()[0].status).toBe(1);
    if (compact)
      expect(source.catalogue()[0].chats).toMatchObject([
        { status: 1 },
        { resource: chat.resource, status: 8 },
      ]);
    else expect(source.catalogue()[0].chats).toBeUndefined();
    source.close();
  }
});

test("delayed subscribe cannot install removed or detached resource incarnations", () => {
  const source = createHostObservation();
  source.addSession(summary, session, [chat]);
  const protocol = createRootProtocol(source);
  protocol.receive(init);
  const pending = protocol.receive(call("subscribe", { channel: chat.resource }));
  expect(pending.valid?.()).toBe(true);
  source.removeSession(summary.resource);
  source.addSession(summary, session, [chat]);
  expect(pending.valid?.()).toBe(false);
  expect(pending.invalid).toMatchObject({ error: { code: -32008 } });
  const next = protocol.receive(call("subscribe", { channel: chat.resource }));
  expect(next.valid?.()).toBe(true);
  protocol.receive(
    JSON.stringify({ jsonrpc: "2.0", method: "unsubscribe", params: { channel: chat.resource } }),
  );
  expect(next.valid?.()).toBe(false);
  protocol.close();
  source.close();
});
