import { EventEmitter, once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { connect } from "node:net";
import type { Socket as TcpSocket } from "node:net";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { startAgentAhp } from "./agent-ahp.ts";

type Sender = { send(sent?: () => void): void; close(): void };
class Socket extends EventEmitter {
  bufferedAmount = 0;
  readonly write: (text: string, done: (error?: Error) => void) => void;
  constructor(write: (text: string, done: (error?: Error) => void) => void) {
    super();
    this.write = write;
  }
  send(text: string, done: (error?: Error) => void): void {
    this.write(text, done);
  }
  pong(_data: Uint8Array, _mask: boolean, done: (error?: Error) => void): void {
    done();
  }
  close(): void {}
  terminate(): void {}
}
function sender(_kind: string, write: Socket["write"]): Sender {
  const rpc = startAgentAhp({
    socket: new Socket(write),
    current: () => true,
    fail: () => {
      throw new Error("Unexpected scheduler failure");
    },
    notification() {},
    capacity() {},
  });
  return {
    send: (sent) => rpc.notify("unsubscribe", {}, undefined, sent),
    close: () => rpc.dispose(),
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
for (const kind of ["gateway"]) {
  test(`${kind} pacing ignores wall clock jumps and millisecond quantization`, () => {
    vi.useFakeTimers();
    const times: number[] = [];
    const output = sender(kind, (_text, done) => {
      times.push(performance.now());
      done();
    });
    output.send();
    vi.setSystemTime(Date.now() + 2000);
    output.send();
    expect(times).toHaveLength(1);
    vi.setSystemTime(Date.now() - 4000);
    vi.advanceTimersByTime(30);
    expect(times).toHaveLength(2);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(10);
    output.close();
  });
  test(`${kind} measures spacing after socket work and preserves causal callbacks`, () => {
    vi.useFakeTimers();
    const times: number[] = [];
    let first = true;
    const output = sender(kind, (_text, done) => {
      if (first) {
        first = false;
        vi.advanceTimersByTime(8);
      }
      times.push(performance.now());
      done();
    });
    output.send(() => {
      expect(times.length).toBeGreaterThanOrEqual(1);
      output.send();
    });
    vi.advanceTimersByTime(40);
    expect(times).toHaveLength(2);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(10);
    output.close();
  });
  test(`${kind} sliding budget has headroom for 100ms of receipt compression`, () => {
    vi.useFakeTimers();
    const times: number[] = [];
    const output = sender(kind, (_text, done) => {
      times.push(performance.now());
      done();
    });
    for (let i = 0; i < 160; i++) output.send();
    vi.advanceTimersByTime(3000);
    expect(times).toHaveLength(160);
    for (const at of times)
      expect(times.filter((time) => time > at - 1100 && time <= at).length).toBeLessThanOrEqual(80);
    output.close();
  });
  test(`${kind} instrumented loopback distinguishes socket writes from receipt timing`, async () => {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected ephemeral port");
    const connection = once(server, "connection");
    const tcp = connect({ host: "127.0.0.1", port: address.port });
    const transportWrites: number[] = [];
    const write = tcp.write.bind(tcp);
    let recording = false;
    let firstWrite = false;
    vi.spyOn(tcp, "write").mockImplementation((...args: Parameters<TcpSocket["write"]>) => {
      if (recording && firstWrite) {
        transportWrites.push(performance.now());
        firstWrite = false;
      }
      return write(...args);
    });
    const client = new WebSocket(`ws://127.0.0.1:${address.port}`, { createConnection: () => tcp });
    const [remote] = await connection;
    if (!(remote instanceof WebSocket)) throw new Error("Expected socket");
    await once(client, "open");
    const writes: number[] = [];
    const receipts: number[] = [];
    const wallOffsets: number[] = [];
    const durations: number[] = [];
    let release: (() => void) | undefined;
    const received = new Promise<void>((resolve) => {
      release = resolve;
    });
    remote.on("message", () => {
      receipts.push(performance.now());
      if (receipts.length === 160) release?.();
    });
    const output = sender(kind, (text, done) => {
      const at = performance.now();
      writes.push(at);
      wallOffsets.push(Date.now() - at);
      recording = true;
      firstWrite = true;
      client.send(text, done);
      recording = false;
      durations.push(performance.now() - at);
    });
    try {
      for (let i = 0; i < 160; i++) output.send();
      await Promise.race([
        received,
        new Promise<void>((_, reject) => {
          const timer = setTimeout(() => reject(new Error("Loopback deadline")), 5000);
          void received.finally(() => clearTimeout(timer));
        }),
      ]);
      const stats = (times: number[]) => ({
        minGap: Math.min(...times.slice(1).map((at, i) => at - times[i])),
        maxWindow: Math.max(
          ...times.map((at) => times.filter((time) => time > at - 1000 && time <= at).length),
        ),
      });
      console.info(
        JSON.stringify({
          kind,
          category: "ordinary",
          writes: stats(writes),
          receipts: stats(receipts),
          transportWrites: stats(transportWrites),
          maxSendToSocketWriteMs: Math.max(...transportWrites.map((at, i) => at - writes[i])),
          maxReceiptDelayMs: Math.max(...receipts.map((at, i) => at - transportWrites[i])),
          wallOffsetRange: Math.max(...wallOffsets) - Math.min(...wallOffsets),
          maxSocketCallMs: Math.max(...durations),
        }),
      );
      expect(transportWrites).toHaveLength(160);
      expect(stats(transportWrites).minGap).toBeGreaterThanOrEqual(10);
      expect(stats(transportWrites).maxWindow).toBeLessThanOrEqual(80);
      expect(stats(writes).minGap).toBeGreaterThanOrEqual(10);
      expect(stats(writes).maxWindow).toBeLessThanOrEqual(80);
      expect(stats(receipts).maxWindow).toBeLessThanOrEqual(80);
    } finally {
      output.close();
      client.terminate();
      remote.terminate();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  }, 8000);
}

test("gateway queue deadlines use elapsed time despite wall clock corrections", () => {
  vi.useFakeTimers();
  const socket = new Socket((_text, done) => done());
  const fail = vi.fn();
  const done = vi.fn();
  const rpc = startAgentAhp({
    socket,
    current: () => true,
    fail,
    notification() {},
    capacity() {},
  });
  rpc.request("initialize", {}, done);
  vi.setSystemTime(Date.now() + 60_000);
  socket.emit("message", Buffer.from('{"jsonrpc":"2.0","id":1,"result":null}'), false);
  expect(done).toHaveBeenCalledWith({ ok: true, value: null });
  rpc.request("initialize", {}, done);
  vi.setSystemTime(Date.now() - 120_000);
  vi.advanceTimersByTime(4999);
  expect(fail).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(fail).toHaveBeenCalledWith("timeout");
  rpc.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

test("gateway does not publish causal completion for a failed socket call", () => {
  const fail = vi.fn();
  const sent = vi.fn();
  const rpc = startAgentAhp({
    socket: new Socket((_text, done) => done(new Error("Synthetic write failure"))),
    current: () => true,
    fail,
    notification() {},
    capacity() {},
  });
  rpc.notify("unsubscribe", {}, undefined, sent);
  expect(fail).toHaveBeenCalledWith("protocol");
  expect(sent).not.toHaveBeenCalled();
  rpc.dispose();
});

test("gateway idle time never earns burst credit", () => {
  vi.useFakeTimers();
  const times: number[] = [];
  const output = sender("gateway", (_text, done) => {
    times.push(performance.now());
    done();
  });
  output.send();
  vi.advanceTimersByTime(5000);
  for (let i = 0; i < 128; i++) output.send();
  expect(times).toHaveLength(2);
  vi.advanceTimersByTime(2000);
  expect(times).toHaveLength(129);
  for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(10);
  output.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("gateway reserves heartbeat capacity at the ordinary limit and enforces the total limit", () => {
  vi.useFakeTimers();
  const times: { at: number; heartbeat: boolean }[] = [];
  const socket = new Socket((text, done) => {
    const value: unknown = JSON.parse(text);
    times.push({
      at: performance.now(),
      heartbeat: typeof value === "object" && value !== null && "result" in value,
    });
    done();
  });
  const fail = vi.fn();
  const rpc = startAgentAhp({
    socket,
    current: () => true,
    fail,
    notification() {},
    capacity() {},
  });
  for (let i = 0; i < 100; i++) rpc.notify("unsubscribe", {});
  vi.advanceTimersByTime(790);
  expect(times).toHaveLength(80);
  for (let id = 0; id < 20; id++)
    socket.emit(
      "message",
      Buffer.from(
        JSON.stringify({ jsonrpc: "2.0", id, method: "ping", params: { channel: "ahp-root://" } }),
      ),
      false,
    );
  vi.advanceTimersByTime(309);
  expect(times).toHaveLength(90);
  expect(times.slice(80).every((item) => item.heartbeat)).toBe(true);
  vi.advanceTimersByTime(2000);
  expect(times).toHaveLength(120);
  for (const item of times) {
    const window = times.filter((other) => other.at > item.at - 1000 && other.at <= item.at);
    expect(window.length).toBeLessThanOrEqual(90);
    expect(window.filter((other) => !other.heartbeat).length).toBeLessThanOrEqual(80);
  }
  expect(fail).not.toHaveBeenCalled();
  rpc.dispose();
  expect(vi.getTimerCount()).toBe(0);
});

test("gateway integer wall timestamps cannot shorten a fractional monotonic interval", () => {
  vi.useFakeTimers();
  let monotonic = 0.9;
  vi.spyOn(performance, "now").mockImplementation(() => monotonic);
  vi.spyOn(Date, "now").mockImplementation(() => Math.floor(monotonic));
  const times: number[] = [];
  const output = sender("gateway", (_text, done) => {
    times.push(performance.now());
    done();
  });
  output.send();
  monotonic = 10.1;
  output.send();
  expect(times).toHaveLength(1);
  monotonic = 10.9;
  vi.advanceTimersByTime(1);
  expect(times).toHaveLength(2);
  expect(times[1] - times[0]).toBeGreaterThanOrEqual(10);
  output.close();
});
