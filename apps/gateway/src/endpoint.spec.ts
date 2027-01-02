import { EventEmitter } from "node:events";
import type { Server } from "node:https";
import {
  steeringProtocol,
  assistantsProtocol,
  modelsProtocol,
  mcpProtocol,
  supportsAssistants,
  debugProtocol,
  sessionsProtocol,
  subprotocol,
  runtimeProtocol,
  gatewayDeadline,
  maxRuntimeCalls,
  codes,
  type Request,
} from "@agent-gateway/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { attach, negotiate } from "./endpoint";
import { Daemons } from "./daemons";
import { Store } from "./store";

test("registration selects the highest common protocol", () => {
  expect(negotiate(new Set([modelsProtocol, mcpProtocol]))).toBe(mcpProtocol);
  expect(negotiate(new Set([modelsProtocol, debugProtocol]))).toBe(debugProtocol);
  expect(negotiate(new Set([debugProtocol, mcpProtocol]))).toBe(mcpProtocol);
  expect(negotiate(new Set([assistantsProtocol, modelsProtocol]))).toBe(modelsProtocol);
  expect(negotiate(new Set([subprotocol, steeringProtocol, assistantsProtocol]))).toBe(
    assistantsProtocol,
  );
  expect(
    negotiate(new Set([subprotocol, runtimeProtocol, sessionsProtocol, steeringProtocol])),
  ).toBe(steeringProtocol);
  expect(negotiate(new Set([subprotocol, runtimeProtocol, sessionsProtocol]))).toBe(
    sessionsProtocol,
  );
  expect(negotiate(new Set([runtimeProtocol, subprotocol]))).toBe(runtimeProtocol);
  expect(negotiate(new Set(["agent-gateway.v1.agents", subprotocol]))).toBe(subprotocol);
});
const server = new EventEmitter();
vi.mock("ws", () => ({
  WebSocket: { OPEN: 1 },
  WebSocketServer: class {
    clients = new Set();
    on = server.on.bind(server);
    close() {
      server.removeAllListeners();
    }
  },
}));

const daemonId = crypto.randomUUID();
const identity = { daemonId, generation: 1 };
const auth: Request = {
  jsonrpc: "2.0",
  id: 1,
  method: "daemon.auth",
  params: { daemonId, key: "dk_" + "a".repeat(43) },
};
const register: Request = {
  jsonrpc: "2.0",
  id: 2,
  method: "daemon.register",
  params: { version: "1.0", os: "linux" },
};
const store = {
  authenticate: vi.fn(() => identity),
  register: vi.fn(),
  onInvalidate: undefined as Store["onInvalidate"],
};
let endpoint: ReturnType<typeof attach>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  endpoint = attach({} as Server, "/ws", store as unknown as Store);
});

afterEach(() => {
  endpoint.close();
  vi.useRealTimers();
});

function peer(...requests: Request[]) {
  return openPeer("", ...requests);
}
function openPeer(protocol: string, ...requests: Request[]) {
  const socket = Object.assign(new EventEmitter(), {
    readyState: 1,
    protocol,
    send: vi.fn(),
    ping: vi.fn(),
    terminate: vi.fn(),
  });
  server.emit("connection", socket);
  for (const rpc of requests) socket.emit("message", Buffer.from(JSON.stringify(rpc)), false);
  return socket;
}

test("registration requires authentication", () => {
  const socket = peer(register);
  expect(store.register).not.toHaveBeenCalled();
  expect(endpoint.registration(daemonId)).toBeUndefined();
  expect(JSON.parse(socket.send.mock.calls[0][0])).toMatchObject({
    id: register.id,
    error: { code: codes.protocol },
  });
});

test("authentication alone does not establish availability or cancel the deadline", () => {
  const socket = peer(auth);
  expect(endpoint.registration(daemonId)).toBeUndefined();
  vi.advanceTimersByTime(10_000);
  expect(socket.terminate).toHaveBeenCalledOnce();
});

test("a delayed close from the previous session keeps the new one online", () => {
  const previous = peer(auth, register);
  expect(store.register).toHaveBeenCalledWith(identity);
  expect(endpoint.registration(daemonId)).toEqual(register.params);
  const updated = { os: "darwin", version: "2.0" } as const;
  const current = peer(auth, { ...register, params: updated });
  expect(previous.terminate).toHaveBeenCalledOnce();
  previous.emit("close");
  expect(endpoint.registration(daemonId)).toEqual(updated);
  current.emit("close");
  expect(endpoint.registration(daemonId)).toBeUndefined();
});

test("invalidating a key disconnects registered and partially authenticated peers", () => {
  const registered = peer(auth, register);
  const pending = peer(auth);
  store.onInvalidate?.(daemonId, "credentials");
  expect(registered.terminate).toHaveBeenCalledOnce();
  expect(pending.terminate).toHaveBeenCalledOnce();
  expect(endpoint.registration(daemonId)).toBeUndefined();
});

test("a missed heartbeat terminates the registered peer", () => {
  const socket = peer(auth, register);
  vi.advanceTimersByTime(20_000);
  expect(socket.ping).toHaveBeenCalledOnce();
  socket.emit("pong");
  vi.advanceTimersByTime(20_000);
  expect(socket.terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(20_000);
  expect(socket.terminate).toHaveBeenCalledOnce();
  socket.emit("close");
  expect(endpoint.registration(daemonId)).toBeUndefined();
});
test("legacy and unavailable daemons receive no calls", async () => {
  await expect(endpoint.call(daemonId, "runtimes.list", {})).rejects.toMatchObject({
    code: "daemon_unavailable",
  });
  const old = peer(auth, register);
  await expect(endpoint.call(daemonId, "runtimes.list", {})).rejects.toMatchObject({
    code: "unsupported_daemon",
  });
  expect(old.send).toHaveBeenCalledTimes(2);
});
test("large, reordered and late responses are scoped to the live registration", async () => {
  const ws = openPeer(runtimeProtocol, auth, register);
  const list = endpoint.call(daemonId, "runtimes.list", {});
  const registry = endpoint.call(daemonId, "runtimes.registry", {});
  const catalog = {
    choices: Array(100).fill({
      registryId: "example",
      name: "Test",
      reference: "pkg",
      version: "1",
      distribution: "npx",
      fingerprint: "a".repeat(64),
    }),
  };
  function respond(index: number, result: unknown) {
    const { id } = JSON.parse(ws.send.mock.calls[index][0]);
    ws.emit("message", Buffer.from(JSON.stringify({ jsonrpc: "2.0", id, result })), false);
  }
  respond(3, catalog);
  await expect(registry).resolves.toEqual(catalog);
  for (let i = 0; i < 10; i++) respond(3, catalog);
  vi.advanceTimersByTime(20000);
  expect(ws.ping).toHaveBeenCalledOnce();
  ws.emit("pong");
  respond(2, { revision: "a".repeat(64), runtimes: [] });
  await expect(list).resolves.toMatchObject({ runtimes: [] });
  const mismatch = endpoint.call(daemonId, "runtimes.check", { runtimeId: "work" });
  respond(4, {
    runtimeId: "other",
    revision: "a".repeat(64),
    check: { protocolVersion: 1, capabilities: [] },
  });
  await expect(mismatch).rejects.toMatchObject({ code: "outcome_unknown" });
  const pending = endpoint.call(daemonId, "runtimes.check", { runtimeId: "test" });
  const next = openPeer(runtimeProtocol, auth, register);
  respond(5, {});
  await expect(pending).rejects.toMatchObject({ code: "outcome_unknown" });
  expect(next.send).toHaveBeenCalledTimes(2);
});
test.each(["revoke", "delete", "close", "timeout"])(
  "release pending calls on %s and never replay",
  async (mode) => {
    const ws = openPeer(runtimeProtocol, auth, register);
    const pending = Array.from({ length: maxRuntimeCalls }, () =>
      endpoint.call(daemonId, "runtimes.list", {}),
    );
    await expect(endpoint.call(daemonId, "runtimes.list", {})).rejects.toMatchObject({
      code: "busy",
    });
    if (mode === "revoke") store.onInvalidate?.(daemonId, "credentials");
    else if (mode === "delete") store.onInvalidate?.(daemonId, "deleted");
    else if (mode === "close") endpoint.close();
    else vi.advanceTimersByTime(gatewayDeadline);
    for (const call of pending)
      await expect(call).rejects.toMatchObject({ code: "outcome_unknown" });
    expect(ws.send).toHaveBeenCalledTimes(2 + maxRuntimeCalls);
  },
);

test("committed deletion closes both peers and publishes once, even after late messages", ({
  onTestFinished,
}) => {
  endpoint.close();
  const db = new Store(":memory:");
  onTestFinished(() => db.close());
  const { token } = db.create("Build");
  const params = db.redeem(token);
  const changed = vi.fn();
  endpoint = attach({} as Server, "/ws", db, { changed });
  const daemons = new Daemons(db, "wss://example.org", (id) => endpoint.registration(id));
  daemons.onChange = changed;
  const registered = peer({ ...auth, params }, register);
  const pending = peer({ ...auth, params });
  expect(daemons.detail(params.daemonId).state).toBe("online");
  changed.mockClear();
  vi.spyOn(db, "delete").mockImplementationOnce(() => {
    throw Error("failed");
  });
  expect(() => daemons.delete(params.daemonId)).toThrow("failed");
  expect(changed).not.toHaveBeenCalled();
  expect(registered.terminate).not.toHaveBeenCalled();
  expect(pending.terminate).not.toHaveBeenCalled();

  daemons.delete(params.daemonId);
  expect(registered.terminate).toHaveBeenCalledOnce();
  expect(pending.terminate).toHaveBeenCalledOnce();
  expect(endpoint.registration(params.daemonId)).toBeUndefined();
  pending.emit("message", Buffer.from(JSON.stringify(register)), false);
  expect(JSON.parse(pending.send.mock.calls[1][0]).error.code).toBe(codes.rejectedKey);
  registered.emit("close");
  pending.emit("close");
  expect(changed).toHaveBeenCalledOnce();
  expect(daemons.list().daemons).toEqual([]);
});
test("execution is fenced by acknowledgement and current registration alongside runtime calls", async () => {
  endpoint.close();
  const sessions = { connected: vi.fn(), receive: vi.fn(), disconnected: vi.fn() };
  endpoint = attach({} as Server, "/ws", store as unknown as Store, { sessions });
  const params = { ...identity, instanceId: crypto.randomUUID() };
  const hello = Buffer.from(
    JSON.stringify({ jsonrpc: "2.0", method: "sessions.instance", params }),
  );
  openPeer(sessionsProtocol, auth).emit("message", hello, false);
  expect(sessions.connected).not.toHaveBeenCalled();
  const ws = openPeer(sessionsProtocol, auth, register);
  ws.emit("message", hello, false);
  expect(sessions.connected).toHaveBeenCalledOnce();
  const owner = {
    ...params,
    conversationId: crypto.randomUUID(),
    environmentRevision: 1,
    turnId: crypto.randomUUID(),
  };
  const data = Buffer.from(
    JSON.stringify({
      jsonrpc: "2.0",
      method: "sessions.progress",
      params: { owner, sequence: 1, event: { kind: "text", text: "first" } },
    }),
  );
  ws.emit("message", data, false);
  const pending = endpoint.call(daemonId, "runtimes.check", { runtimeId: "work" });
  vi.advanceTimersByTime(20000);
  expect(ws.ping).toHaveBeenCalledOnce();
  ws.emit("pong");
  const { id } = JSON.parse(ws.send.mock.calls.at(-1)![0]);
  ws.emit(
    "message",
    Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        result: {
          runtimeId: "work",
          revision: "a".repeat(64),
          check: { protocolVersion: 1, capabilities: [] },
        },
      }),
    ),
    false,
  );
  await expect(pending).resolves.toMatchObject({ runtimeId: "work" });
  openPeer(sessionsProtocol, auth, register);
  ws.emit("message", data, false);
  expect(sessions.receive).toHaveBeenCalledOnce();
  expect(sessions.disconnected).toHaveBeenCalledOnce();
});

test.each([
  sessionsProtocol,
  steeringProtocol,
  assistantsProtocol,
  modelsProtocol,
  debugProtocol,
  mcpProtocol,
])("negotiated frames on %s", (protocol) => {
  endpoint.close();
  const sessions = { connected: vi.fn(), receive: vi.fn(), disconnected: vi.fn() };
  endpoint = attach({} as Server, "/ws", store as unknown as Store, { sessions });
  const params = { ...identity, instanceId: crypto.randomUUID() };
  const ws = openPeer(protocol, auth, register);
  ws.emit(
    "message",
    Buffer.from(JSON.stringify({ jsonrpc: "2.0", method: "sessions.instance", params })),
    false,
  );
  const peer = sessions.connected.mock.calls[0][0];
  const owner = {
    ...params,
    conversationId: crypto.randomUUID(),
    environmentRevision: 1,
    turnId: crypto.randomUUID(),
  };
  const session = { bindingId: crypto.randomUUID(), sessionId: "live" };
  const start = {
    jsonrpc: "2.0",
    id: "s:1",
    method: "sessions.start",
    params: { owner, session, runtimeId: "local", workspace: "/app", text: "hi", deadline: 123 },
  };
  expect(peer.send(start)).toBe(true);
  expect(
    peer.send({
      ...start,
      params: {
        ...start.params,
        workspace: "scratch",
        runtimeId: "builtin:pi",
        pi: {
          version: "a".repeat(64),
          model: "test",
          baseUrl: "https://example.test/v1",
          auth: { mode: "none" },
          key: null,
          headers: [],
        },
      },
    }),
  ).toBe(supportsAssistants(protocol));
  expect(
    peer.send({
      ...start,
      params: { ...start.params, instructions: { mode: "append", text: "private" } },
    }),
  ).toBe(supportsAssistants(protocol));
  expect(
    peer.send({
      ...start,
      method: "sessions.steer",
      params: { owner, session, inputId: crypto.randomUUID(), text: "stop", deadline: 123 },
    }),
  ).toBe(protocol !== sessionsProtocol);
  expect(peer.assistants).toBe(supportsAssistants(protocol));
  expect(peer.steering).toBe(protocol !== sessionsProtocol);
});

test.each([subprotocol, runtimeProtocol, sessionsProtocol, steeringProtocol, assistantsProtocol])(
  "never resolves or sends lookup credentials on %s",
  async (protocol) => {
    const ws = openPeer(protocol, auth, register);
    ws.send.mockClear();
    const resolve = vi.fn();
    await expect(endpoint.listModels(daemonId, resolve)).rejects.toMatchObject({
      code: "unsupported_daemon",
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(ws.send).not.toHaveBeenCalled();
  },
);

test.each([mcpProtocol, debugProtocol, modelsProtocol])(
  "model replies stay on the requesting registration %s",
  async (protocol) => {
    const resolve = () => ({
      baseUrl: "https://example.test",
      auth: { mode: "none" as const },
      key: null,
      headers: [],
    });
    const first = openPeer(protocol, auth, register);
    const pending = endpoint.listModels(daemonId, resolve);
    const request = JSON.parse(first.send.mock.lastCall![0]);
    expect(request).toMatchObject({ method: "providers.models", params: resolve() });
    const second = openPeer(protocol, auth, register);
    await expect(pending).rejects.toMatchObject({ code: "daemon_unavailable" });
    const next = endpoint.listModels(daemonId, resolve);
    const reply = (id: string, model: string) =>
      Buffer.from(JSON.stringify({ jsonrpc: "2.0", id, result: { models: [model] } }));
    const id = JSON.parse(second.send.mock.lastCall![0]).id;
    expect(id).not.toBe(request.id);
    first.emit("message", reply(id, "stale"), false);
    second.emit("message", reply(request.id, "stale"), false);
    second.emit("message", reply(id, "new"), false);
    await expect(next).resolves.toMatchObject({ result: { models: ["new"] } });
  },
);

test("Debug only reaches the acknowledged current peer on a separate route", () => {
  endpoint.close();
  const sessions = {
    connected: vi.fn(),
    disconnected: vi.fn(),
    receive: vi.fn(),
    debugFrame: vi.fn(),
  };
  endpoint = attach({} as Server, "/ws", store as unknown as Store, { sessions });
  const socket = openPeer(debugProtocol, auth);
  const params = { ...identity, instanceId: crypto.randomUUID() };
  const frame = {
    jsonrpc: "2.0",
    method: "debug.ready",
    params: {
      ...params,
      conversationId: crypto.randomUUID(),
      subscriptionId: crypto.randomUUID(),
      environmentRevision: 1,
      boundary: crypto.randomUUID(),
    },
  };
  const emit = (value: unknown) =>
    socket.emit("message", Buffer.from(JSON.stringify(value)), false);
  emit(frame);
  emit(register);
  emit(frame);
  emit({ jsonrpc: "2.0", method: "sessions.instance", params });
  emit({ ...frame, params: { ...frame.params, instanceId: crypto.randomUUID() } });
  expect(sessions.debugFrame).not.toHaveBeenCalled();
  emit(frame);
  const peer = sessions.connected.mock.calls[0][0];
  expect(peer.debug({ ...frame, method: "debug.subscribe" })).toBe(true);
  openPeer(debugProtocol, auth, register);
  expect(peer.debug({ ...frame, method: "debug.subscribe" })).toBe(false);
  emit(frame);
  expect(sessions.debugFrame).toHaveBeenCalledOnce();
  expect(sessions.receive).not.toHaveBeenCalled();
});

test("keeps live MCP exchanges independent of heartbeats, management and progress on replacement", async () => {
  endpoint.close();
  const sessions = {
    connected: vi.fn(),
    receive: vi.fn(),
    disconnected: vi.fn(),
    mcp: vi.fn(
      (_peer: unknown, _request: unknown, signal: AbortSignal) =>
        new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(Error()))),
    ),
  };
  endpoint = attach({} as Server, "/ws", store as unknown as Store, { sessions });
  const first = openPeer(mcpProtocol, auth, register);
  const instance = { ...identity, instanceId: crypto.randomUUID() };
  const owner = {
    ...instance,
    conversationId: crypto.randomUUID(),
    environmentRevision: 1,
    turnId: crypto.randomUUID(),
  };
  const rpc = (msg: object) =>
    first.emit("message", Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...msg })), false);
  rpc({ method: "sessions.instance", params: instance });
  const list = () =>
    rpc({
      id: "m:" + crypto.randomUUID(),
      method: "mcp.list",
      params: { owner, catalogId: crypto.randomUUID(), offset: 0 },
    });
  list();
  list();
  expect(sessions.mcp).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(20000);
  expect(first.ping).toHaveBeenCalledOnce();
  first.emit("pong");
  const pending = endpoint.listModels(daemonId, () => ({
    baseUrl: "https://example.test",
    auth: { mode: "none" },
    key: null,
    headers: [],
  }));
  rpc({ id: JSON.parse(first.send.mock.lastCall![0]).id, result: { models: ["A"] } });
  await expect(pending).resolves.toMatchObject({ result: { models: ["A"] } });
  openPeer(modelsProtocol, auth, register);
  list();
  expect(sessions.mcp.mock.calls.every(([, , signal]) => signal.aborted)).toBe(true);
  expect(sessions.mcp).toHaveBeenCalledTimes(2);
  expect(sessions.receive).not.toHaveBeenCalled();
});
