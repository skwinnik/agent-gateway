import { EventEmitter } from "node:events";
import type { Server } from "node:https";
import { codes, type Request } from "@agent-gateway/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { attach } from "./endpoint";
import type { Store } from "./store";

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
  const socket = Object.assign(new EventEmitter(), {
    readyState: 1,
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
  store.onInvalidate?.(daemonId);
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
