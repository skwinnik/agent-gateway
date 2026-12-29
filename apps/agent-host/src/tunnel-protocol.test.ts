import { expect, test } from "vite-plus/test";
import { createRootProtocol } from "./tunnel-protocol.ts";
import { createHostObservation } from "./host-observation.ts";
import { chat, session, summary } from "./observation.test-helper.ts";
import { record } from "./observation-types.ts";

// Independent wire expectations: microsoft/agent-host-protocol
// 47e5e83367002182b13cbd5acb6587790edda77a, common/commands.ts and channels-root/state.ts.
const params = {
  channel: "ahp-root://",
  protocolVersions: ["0.3.0"],
  clientId: "fixture",
  initialSubscriptions: ["ahp-root://"],
};
const request = (id: string | number, method: string, value: unknown) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params: value });

test("root initialization and ping echo IDs without advertising execution", () => {
  const protocol = createRootProtocol();
  expect(protocol.receive(request(0, "ping", { channel: "ahp-root://" }))).toEqual({
    response: { jsonrpc: "2.0", id: 0, result: null },
    ping: true,
  });
  expect(protocol.receive(request("init", "initialize", params))).toEqual({
    initialized: true,
    response: {
      jsonrpc: "2.0",
      id: "init",
      result: {
        protocolVersion: "0.3.0",
        serverSeq: 0,
        snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 0 }],
      },
    },
  });
  expect(protocol.receive(request(2, "ping", { channel: "ahp-root://" }))).toMatchObject({
    ping: true,
    response: { id: 2, result: null },
  });
  expect(protocol.receive(request(3, "reconnect", {}))).toMatchObject({
    response: { id: 3, error: { code: -32602 } },
  });
});

test("optional subscription omission is standard, unsupported offers and invalid params cannot initialize", () => {
  expect(
    createRootProtocol().receive(
      request(1, "initialize", {
        channel: "ahp-root://",
        protocolVersions: ["0.3.0"],
        clientId: "fixture",
        _meta: { future: true },
      }),
    ),
  ).toMatchObject({ initialized: true });
  expect(
    createRootProtocol().receive(
      request(1, "initialize", { ...params, protocolVersions: ["0.2.0"] }),
    ),
  ).toMatchObject({
    fatal: true,
    response: { error: { code: -32005, data: { supportedVersions: ["0.3.0"] } } },
  });
  for (const invalid of [
    null,
    {},
    { ...params, clientId: "" },
    { ...params, protocolVersions: [3] },
    { ...params, initialSubscriptions: [42] },
    { ...params, channel: "session://" },
  ]) {
    expect(createRootProtocol().receive(request(1, "initialize", invalid))).toMatchObject({
      response: { error: { code: -32602 } },
    });
  }
  expect(createRootProtocol().receive(request(1, "ping", {}))).toMatchObject({
    response: { error: { code: -32602 } },
  });
});

test("malformed envelopes, duplicate initialization and unsolicited responses are fatal", () => {
  for (const text of [
    "{",
    "[]",
    "null",
    "{}",
    '{"jsonrpc":"2.0","id":null,"method":"ping"}',
    '{"jsonrpc":"2.0","id":1,"result":null}',
    '{"jsonrpc":"2.0","method":"ping","result":null}',
  ]) {
    expect(createRootProtocol().receive(text)).toEqual({ fatal: true });
  }
  const protocol = createRootProtocol();
  protocol.receive(request(1, "initialize", params));
  expect(protocol.receive(request(2, "initialize", params))).toMatchObject({ fatal: true });
  expect(
    protocol.receive(JSON.stringify({ jsonrpc: "2.0", method: "optional/future", params: {} })),
  ).toEqual({});
});

test.each([
  { removal: "chat", parents: false },
  { removal: "chat", parents: true },
  { removal: "session", parents: false },
  { removal: "session", parents: true },
])(
  "$removal removal reclaims capacity and invalidates delivery with parents=$parents",
  ({ removal, parents }) => {
    const source = createHostObservation();
    source.addSession(summary, session, [chat]);
    const channels = [chat.resource, ...(parents ? [params.channel, summary.resource] : [])];
    const fillers = Array.from({ length: 130 }, (_, i) => `ahp-session:/filler-${i}`);
    for (const resource of fillers)
      source.addSession({ ...summary, resource }, { ...session, chats: [] }, []);
    channels.push(...fillers.slice(0, 128 - channels.length));
    const queued: { channel: unknown; valid: () => boolean }[] = [];
    const protocol = createRootProtocol(source, (message, valid) => {
      queued.push({ channel: record(message.params) ? message.params.channel : undefined, valid });
    });
    try {
      expect(
        protocol.receive(
          request("init", "initialize", { ...params, initialSubscriptions: channels }),
        ),
      ).toMatchObject({ initialized: true });
      const pending = protocol.receive(request("pending", "subscribe", { channel: chat.resource }));
      source.dispatch(chat.resource, {
        type: "chat/turnStarted",
        turnId: "old",
        startedAt: summary.createdAt,
        message: { text: "Synthetic", origin: { kind: "user" } },
      });
      const old = queued.filter((item) => item.channel === chat.resource);
      expect(old).toHaveLength(1);
      expect(old.every((item) => item.valid())).toBe(true);
      expect(pending.valid?.()).toBe(true);
      expect(
        protocol.receive(request("full", "subscribe", { channel: fillers[128] })),
      ).toMatchObject({ response: { error: { code: -32603 } } });

      if (removal === "chat")
        source.dispatch(summary.resource, { type: "session/chatRemoved", chat: chat.resource });
      else source.removeSession(summary.resource);
      expect(source.snapshot(chat.resource)).toBeUndefined();
      expect(pending.valid?.()).toBe(false);
      expect(old.every((item) => !item.valid())).toBe(true);
      const reclaimed = removal === "session" && parents ? 2 : 1;
      for (let i = 0; i < reclaimed; i++)
        expect(
          protocol.receive(request(`reclaimed-${i}`, "subscribe", { channel: fillers[128 + i] })),
        ).toMatchObject({ response: { result: { snapshot: { resource: fillers[128 + i] } } } });
      expect(
        protocol.receive(request("still-full", "subscribe", { channel: fillers[127] })),
      ).toMatchObject({ response: { error: { code: -32603 } } });
      for (let i = 0; i < reclaimed; i++)
        protocol.receive(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "unsubscribe",
            params: { channel: fillers[128 + i] },
          }),
        );

      if (removal === "chat") source.addChat(summary.resource, chat, chat);
      else source.addSession(summary, session, [chat]);
      queued.length = 0;
      source.dispatch(chat.resource, {
        type: "chat/turnStarted",
        turnId: "new",
        startedAt: summary.createdAt,
        message: { text: "Synthetic", origin: { kind: "user" } },
      });
      expect(queued.filter((item) => item.channel === chat.resource)).toEqual([]);
      if (removal === "session")
        expect(queued.filter((item) => item.channel === summary.resource)).toEqual([]);
      const fresh = protocol.receive(request("fresh", "subscribe", { channel: chat.resource }));
      expect(fresh.valid?.()).toBe(true);
      expect(pending.valid?.()).toBe(false);
      expect(old.every((item) => !item.valid())).toBe(true);
      source.dispatch(chat.resource, { type: "chat/turnComplete", turnId: "new", duration: 1 });
      expect(queued.filter((item) => item.channel === chat.resource && item.valid())).toHaveLength(
        1,
      );
    } finally {
      protocol.close();
      source.close();
    }
  },
);

test("removed chat delivery never resumes until a fresh subscription", () => {
  const source = createHostObservation();
  source.addSession(summary, session, [chat]);
  const sent: unknown[] = [];
  const protocol = createRootProtocol(source, (message, valid) => {
    if (valid()) sent.push(message);
  });
  try {
    protocol.receive(
      request("init", "initialize", { ...params, initialSubscriptions: [chat.resource] }),
    );
    source.dispatch(summary.resource, { type: "session/chatRemoved", chat: chat.resource });
    source.addChat(summary.resource, chat, chat);
    source.dispatch(chat.resource, {
      type: "chat/turnStarted",
      turnId: "new",
      startedAt: summary.createdAt,
      message: { text: "Synthetic", origin: { kind: "user" } },
    });
    expect(sent).toEqual([]);
    expect(
      protocol.receive(request("fresh", "subscribe", { channel: chat.resource })).valid?.(),
    ).toBe(true);
    source.dispatch(chat.resource, { type: "chat/turnComplete", turnId: "new", duration: 1 });
    expect(sent).toHaveLength(1);
  } finally {
    protocol.close();
    source.close();
  }
});
