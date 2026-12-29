import { EventEmitter } from "node:events";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { createAgentTunnels } from "./agent-tunnels.ts";

// Independent wire examples pinned to microsoft/agent-host-protocol
// 47e5e83367002182b13cbd5acb6587790edda77a (0.3.0).
class Peer extends EventEmitter {
  bufferedAmount = 0;
  pong(_data: Uint8Array, _mask: boolean, callback: (error?: Error) => void): void {
    callback();
  }
  sent: string[] = [];
  closes: number[] = [];
  terminated = false;
  send(data: string, callback: (error?: Error) => void): void {
    this.sent.push(data);
    callback();
    const request: unknown = JSON.parse(data);
    if (
      typeof request === "object" &&
      request !== null &&
      "method" in request &&
      request.method === "listSessions" &&
      "id" in request &&
      typeof request.id === "number"
    ) {
      const id = request.id;
      // A real peer cannot reply until send returns and the RPC is marked sent.
      queueMicrotask(() => this.reply({ items: [] }, id));
    }
  }
  requestId(method: string): number {
    for (const text of [...this.sent].reverse()) {
      const r: unknown = JSON.parse(text);
      if (
        typeof r === "object" &&
        r !== null &&
        "method" in r &&
        r.method === method &&
        "id" in r &&
        typeof r.id === "number"
      )
        return r.id;
    }
    throw new Error("Missing request");
  }
  close(code: number): void {
    this.closes.push(code);
  }
  terminate(): void {
    this.terminated = true;
    this.emit("close");
  }
  reply(result: unknown, id = this.requestId("initialize")): void {
    this.emit("message", Buffer.from(JSON.stringify({ jsonrpc: "2.0", id, result })), false);
  }
}
const identity = (agentId = "a", expiresAt = Date.now() + 60000) => ({
  agentId,
  fingerprint: "fingerprint",
  expiresAt,
});
const result = (agents: unknown[] = []) => ({
  protocolVersion: "0.3.0",
  serverSeq: 0,
  snapshots: [{ resource: "ahp-root://", state: { agents }, fromSeq: 0 }],
});
afterEach(() => vi.useRealTimers());

test("initializes the standard root and permits empty and complete native catalogues", () => {
  vi.useFakeTimers();
  const tunnels = createAgentTunnels();
  for (const agents of [
    [],
    [
      {
        provider: "native",
        displayName: "Native",
        description: "Test",
        models: [{ id: "model", provider: "native", name: "Model", _meta: { future: true } }],
        _meta: { future: true },
      },
    ],
  ]) {
    const peer = new Peer();
    tunnels.accept(identity(), peer);
    expect(JSON.parse(peer.sent[0] ?? "")).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        channel: "ahp-root://",
        protocolVersions: ["0.3.0"],
        initialSubscriptions: ["ahp-root://"],
        clientId: expect.any(String),
      },
    });
    expect(tunnels.phase("a")).toBe("initializing");
    peer.reply(result(agents));
    expect(tunnels.phase("a")).toBe("ready");
    tunnels.disable("a");
  }
  tunnels.shutdown();
  expect(vi.getTimerCount()).toBe(0);
});

test.each([
  {},
  { protocolVersion: "0.4.0", serverSeq: 0, snapshots: [] },
  { ...result(), serverSeq: -1 },
  { ...result(), serverSeq: 0.1 },
  { ...result(), snapshots: [] },
  { ...result(), snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 1 }] },
  result([{}]),
  result([{ provider: "x", displayName: "X", description: 1, models: [] }]),
  result([{ provider: "x", displayName: "X", description: "", models: [{}] }]),
])("invalid initialization cannot grant readiness: %j", async (value) => {
  vi.useFakeTimers();
  const tunnels = createAgentTunnels();
  const peer = new Peer();
  tunnels.accept(identity(), peer);
  peer.reply(value);
  expect(tunnels.phase("a")).toBeUndefined();
  await vi.advanceTimersByTimeAsync(2000);
  expect(peer.terminated).toBe(true);
  tunnels.shutdown();
});

test("replacement revokes old callbacks and expiry; disable closes within two seconds", async () => {
  vi.useFakeTimers();
  const tunnels = createAgentTunnels();
  const old = new Peer();
  tunnels.accept(identity("a", Date.now() + 1000), old);
  const fresh = new Peer();
  tunnels.accept(identity(), fresh);
  expect(old.closes).toEqual([4001]);
  old.reply(result());
  old.emit("close");
  await vi.advanceTimersByTimeAsync(1000);
  expect(tunnels.phase("a")).toBe("initializing");
  fresh.reply(result());
  tunnels.disable("a");
  expect(tunnels.phase("a")).toBeUndefined();
  expect(fresh.closes).toEqual([4003]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(fresh.terminated).toBe(true);
  tunnels.shutdown();
  expect(vi.getTimerCount()).toBe(0);
});

test.each([false, true])(
  "expiry removes authority even when close frames are lost (ready=%s)",
  async (ready) => {
    vi.useFakeTimers();
    const tunnels = createAgentTunnels();
    const peer = new Peer();
    tunnels.accept(identity("a", Date.now() + 1000), peer);
    if (ready) peer.reply(result());
    await vi.advanceTimersByTimeAsync(1000);
    expect(tunnels.phase("a")).toBeUndefined();
    expect(peer.closes).toEqual([4003]);
    peer.reply(result());
    await vi.advanceTimersByTimeAsync(2000);
    expect(peer.terminated).toBe(true);
    tunnels.shutdown();
  },
);

test("bounds current and retired generations while allowing replacement at capacity", () => {
  vi.useFakeTimers();
  const tunnels = createAgentTunnels();
  for (let i = 0; i < 256; i++) tunnels.accept(identity(String(i)), new Peer());
  expect(tunnels.canAccept("new")).toBe(false);
  expect(tunnels.canAccept("0")).toBe(true);
  const retired: Peer[] = [];
  for (let i = 0; i < 70; i++) {
    const peer = new Peer();
    tunnels.accept(identity("0"), peer);
    retired.push(peer);
  }
  expect(retired.filter((peer) => !peer.terminated).length).toBeLessThanOrEqual(65);
  tunnels.shutdown();
  expect(vi.getTimerCount()).toBe(0);
});

test("only a correlated AHP ping result sustains readiness; control pong cannot", async () => {
  vi.useFakeTimers();
  const tunnels = createAgentTunnels();
  const peer = new Peer();
  tunnels.accept(identity(), peer);
  peer.reply(result());
  await vi.advanceTimersByTimeAsync(20000);
  expect(JSON.parse(peer.sent.at(-1) ?? "")).toEqual({
    jsonrpc: "2.0",
    id: peer.requestId("ping"),
    method: "ping",
    params: { channel: "ahp-root://" },
  });
  peer.emit("pong", Buffer.alloc(0));
  await vi.advanceTimersByTimeAsync(10000);
  expect(tunnels.phase("a")).toBeUndefined();
  expect(peer.closes).toEqual([1011]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(peer.terminated).toBe(true);
  tunnels.shutdown();
});

test.each(["wrong-id", "binary", "batch", "malformed", "oversized", "rate", "slow", "timeout"])(
  "bounds invalid peer traffic: %s",
  async (kind) => {
    vi.useFakeTimers();
    const tunnels = createAgentTunnels();
    const peer = new Peer();
    tunnels.accept(identity(), peer);
    if (kind === "wrong-id") peer.reply(result(), 9);
    if (kind === "binary") peer.emit("message", Buffer.from("{}"), true);
    if (kind === "batch") peer.emit("message", Buffer.from("[]"), false);
    if (kind === "malformed") peer.emit("message", Buffer.from("{"), false);
    if (kind === "oversized") peer.emit("message", Buffer.alloc(1048577), false);
    if (kind === "rate")
      for (let i = 0; i < 101; i++)
        peer.emit("message", Buffer.from('{"jsonrpc":"2.0","method":"future"}'), false);
    if (kind === "slow") {
      peer.bufferedAmount = 4194305;
      peer.reply(result());
      await vi.advanceTimersByTimeAsync(20000);
    }
    if (kind === "timeout") await vi.advanceTimersByTimeAsync(5000);
    expect(tunnels.phase("a")).toBeUndefined();
    tunnels.shutdown();
    expect(vi.getTimerCount()).toBe(0);
  },
);

test.each(["provider", "displayName", "description", "models"])(
  "requires each native agent field: %s",
  (field) => {
    vi.useFakeTimers();
    for (const invalid of [undefined, 42]) {
      const tunnels = createAgentTunnels();
      const peer = new Peer();
      const descriptor: Record<string, unknown> = {
        provider: "x",
        displayName: "X",
        description: "Test",
        models: [],
      };
      descriptor[field] = invalid;
      tunnels.accept(identity(), peer);
      peer.reply(result([descriptor]));
      expect(tunnels.phase("a")).toBeUndefined();
      tunnels.shutdown();
    }
  },
);

test.each(["id", "provider", "name"])("requires each native model field: %s", (field) => {
  vi.useFakeTimers();
  for (const invalid of [undefined, false]) {
    const tunnels = createAgentTunnels();
    const peer = new Peer();
    const model: Record<string, unknown> = { id: "model", provider: "x", name: "Model" };
    model[field] = invalid;
    tunnels.accept(identity(), peer);
    peer.reply(result([{ provider: "x", displayName: "X", description: "Test", models: [model] }]));
    expect(tunnels.phase("a")).toBeUndefined();
    tunnels.shutdown();
  }
});

test("standard incoming ping works before initialization; other requests are never dispatched", async () => {
  vi.useFakeTimers();
  const tunnels = createAgentTunnels();
  const peer = new Peer();
  tunnels.accept(identity(), peer);
  peer.emit(
    "message",
    Buffer.from(
      '{"jsonrpc":"2.0","id":"peer-ping","method":"ping","params":{"channel":"ahp-root://"}}',
    ),
    false,
  );
  await vi.advanceTimersByTimeAsync(10);
  expect(JSON.parse(peer.sent[1] ?? "")).toEqual({ jsonrpc: "2.0", id: "peer-ping", result: null });
  peer.emit(
    "message",
    Buffer.from('{"jsonrpc":"2.0","id":"command","method":"createSession","params":{}}'),
    false,
  );
  await vi.advanceTimersByTimeAsync(10);
  expect(JSON.parse(peer.sent[2] ?? "")).toEqual({
    jsonrpc: "2.0",
    id: "command",
    error: { code: -32601, message: "Method not found" },
  });
  expect(tunnels.phase("a")).toBe("initializing");
  peer.reply({
    ...result(),
    _meta: { future: true },
    serverInfo: { name: "Fixture", version: "1" },
  });
  expect(tunnels.phase("a")).toBe("ready");
  await vi.advanceTimersByTimeAsync(20000);
  await vi.advanceTimersByTimeAsync(9000);
  peer.reply(null, peer.requestId("ping"));
  expect(tunnels.phase("a")).toBe("ready");
  await vi.advanceTimersByTimeAsync(11000);
  expect(JSON.parse(peer.sent.at(-1) ?? "")).toMatchObject({
    id: peer.requestId("ping"),
    method: "ping",
  });
  tunnels.shutdown();
  expect(vi.getTimerCount()).toBe(0);
});

test.each([
  {
    jsonrpc: "2.0",
    id: 1,
    error: { code: -32005, message: "Unsupported", data: { supportedVersions: ["0.4.0"] } },
  },
  { jsonrpc: "2.0", id: 1, result: result(), error: {} },
  { jsonrpc: "1.0", id: 1, result: result() },
  { jsonrpc: "2.0", id: 1, result: result(), method: "ping" },
  { jsonrpc: "2.0", method: "ping", params: null },
  { jsonrpc: "2.0", method: 1 },
  { jsonrpc: "2.0", id: null, method: "ping" },
])("invalid envelopes and unsupported version cannot grant readiness: %j", (value) => {
  vi.useFakeTimers();
  const tunnels = createAgentTunnels();
  const peer = new Peer();
  tunnels.accept(identity(), peer);
  peer.emit("message", Buffer.from(JSON.stringify(value)), false);
  expect(tunnels.phase("a")).toBeUndefined();
  tunnels.shutdown();
});

test("wall-clock expiry is checked before readiness even before its timer runs", () => {
  vi.useFakeTimers();
  const tunnels = createAgentTunnels();
  const peer = new Peer();
  tunnels.accept(identity("a", Date.now() + 1000), peer);
  vi.setSystemTime(Date.now() + 2000);
  peer.reply(result());
  expect(tunnels.phase("a")).toBeUndefined();
  expect(peer.closes).toEqual([4003]);
  tunnels.shutdown();
});

test("long-lived certificate timers do not overflow Node timers", async () => {
  vi.useFakeTimers();
  const tunnels = createAgentTunnels();
  const peer = new Peer();
  tunnels.accept(identity("a", Date.now() + 90 * 86400000), peer);
  peer.reply(result());
  await vi.advanceTimersByTimeAsync(1);
  expect(tunnels.phase("a")).toBe("ready");
  tunnels.shutdown();
});

test("late send failure and duplicate result cannot mutate a replacement", () => {
  vi.useFakeTimers();
  class DelayedPeer extends Peer {
    callback: ((error?: Error) => void) | undefined;
    override send(data: string, callback: (error?: Error) => void): void {
      this.sent.push(data);
      this.callback = callback;
    }
  }
  const tunnels = createAgentTunnels();
  const old = new DelayedPeer();
  tunnels.accept(identity(), old);
  const replacement = new Peer();
  tunnels.accept(identity(), replacement);
  replacement.reply(result());
  expect(tunnels.phase("a"), "before late callback").toBe("ready");
  old.callback?.(new Error("Late failure"));
  expect(tunnels.phase("a"), "after late callback").toBe("ready");
  old.reply(result());
  expect(tunnels.phase("a"), "after old reply").toBe("ready");
  old.emit("error", new Error("Late transport failure"));
  expect(tunnels.phase("a")).toBe("ready");
  expect(replacement.closes).toEqual([]);
  replacement.reply(result());
  expect(tunnels.phase("a")).toBeUndefined();
  tunnels.shutdown();
});

test("control traffic has the same rate and output bounds and never grants readiness", () => {
  vi.useFakeTimers();
  class ControlPeer extends Peer {
    pongs = 0;
    override pong(_data: Uint8Array, _mask: boolean, callback: (error?: Error) => void): void {
      this.pongs++;
      callback();
    }
  }
  const tunnels = createAgentTunnels();
  const peer = new ControlPeer();
  tunnels.accept(identity(), peer);
  peer.emit("ping", Buffer.from("hello"));
  expect(peer.pongs).toBe(1);
  expect(tunnels.phase("a")).toBe("initializing");
  for (let i = 0; i < 100; i++) peer.emit("pong", Buffer.alloc(0));
  expect(tunnels.phase("a")).toBeUndefined();
  const slow = new ControlPeer();
  tunnels.accept(identity(), slow);
  slow.bufferedAmount = 4194304;
  slow.emit("ping", Buffer.from("hello"));
  expect(slow.pongs).toBe(0);
  expect(tunnels.phase("a")).toBeUndefined();
  tunnels.shutdown();
});
