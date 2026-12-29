import { channel } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { expect, test, vi } from "vite-plus/test";
import { startAgentAhp } from "./agent-ahp.ts";
import { addQueueSample, emptyQueueAggregate } from "../../../tests/fixtures/queue-measurement.ts";

type BlockedWrites = {
  socket: Socket;
  rpc: ReturnType<typeof startAgentAhp>;
  fail: ReturnType<typeof vi.fn>;
  completions: ((error?: Error) => void)[];
  counts: number[];
  heartbeat: () => void;
  ordinary: () => void;
};

function withBlockedWrites(run: (fixture: BlockedWrites) => void): void {
  vi.useFakeTimers();
  const diagnostics = channel("agent-gateway.gateway.outbound");
  const counts: number[] = [];
  const sample = (value: unknown): void => {
    if (
      typeof value !== "object" ||
      value === null ||
      !("pending" in value) ||
      typeof value.pending !== "number"
    )
      throw new Error("Expected numeric pending count");
    counts.push(value.pending);
  };
  diagnostics.subscribe(sample);
  const socket = new Socket();
  const completions: ((error?: Error) => void)[] = [];
  socket.send = (text, done) => {
    const bytes = Buffer.byteLength(text) + 10;
    socket.bufferedAmount += bytes;
    let completed = false;
    completions.push((error) => {
      if (!completed) socket.bufferedAmount -= bytes;
      completed = true;
      done(error);
    });
  };
  const fail = vi.fn();
  const rpc = startAgentAhp({
    socket,
    current: () => true,
    fail,
    notification() {},
    capacity() {},
  });
  let id = 0;
  const receive = (method: string): void => {
    socket.emit(
      "message",
      Buffer.from(
        JSON.stringify({ jsonrpc: "2.0", id: id++, method, params: { channel: "ahp-root://" } }),
      ),
      false,
    );
  };
  try {
    run({
      socket,
      rpc,
      fail,
      completions,
      counts,
      heartbeat: () => receive("ping"),
      ordinary: () => receive("synthetic/unsupported"),
    });
  } finally {
    rpc.dispose();
    for (const complete of completions) complete();
    diagnostics.unsubscribe(sample);
    const timers = vi.getTimerCount();
    vi.useRealTimers();
    expect(timers).toBe(0);
  }
}

test.each([0, 20])(
  "gateway counts queued and blocked writes at the 254 ordinary and 256 total limits (%i ms)",
  (spacing) => {
    withBlockedWrites(({ rpc, ordinary, heartbeat, fail, completions, counts, socket }) => {
      for (let i = 0; i < 254; i++) {
        if (spacing) ordinary();
        else rpc.notify("unsubscribe", {});
        vi.advanceTimersByTime(spacing);
      }
      expect(fail).not.toHaveBeenCalled();
      expect(counts.at(-1)).toBe(254);
      expect(completions).toHaveLength(spacing ? 254 : 1);
      rpc.notify("unsubscribe", {});
      expect(fail).toHaveBeenCalledExactlyOnceWith("protocol");
      heartbeat();
      heartbeat();
      expect(counts.at(-1)).toBe(256);
      expect(fail).toHaveBeenCalledTimes(1);
      heartbeat();
      rpc.notify("unsubscribe", {});
      expect(fail).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(4000);
      expect(completions).toHaveLength(256);
      expect(Math.max(...counts)).toBe(256);
      expect(socket.bufferedAmount).toBeLessThan(4_194_304 - 4096);
    });
  },
);

test("gateway releases only the completed write's class and ignores duplicate completions", () => {
  withBlockedWrites(({ ordinary, heartbeat, rpc, fail, completions, counts, socket }) => {
    for (let i = 0; i < 254; i++) {
      ordinary();
      vi.advanceTimersByTime(20);
    }
    heartbeat();
    vi.advanceTimersByTime(20);
    heartbeat();
    vi.advanceTimersByTime(20);
    expect(completions).toHaveLength(256);
    completions[254]?.();
    completions[254]?.();
    expect(counts.at(-1)).toBe(255);
    rpc.notify("unsubscribe", {});
    expect(fail).toHaveBeenCalledExactlyOnceWith("protocol");
    heartbeat();
    vi.advanceTimersByTime(20);
    expect(counts.at(-1)).toBe(256);
    completions[0]?.();
    completions[0]?.();
    expect(counts.at(-1)).toBe(255);
    rpc.notify("unsubscribe", {});
    vi.advanceTimersByTime(20);
    expect(counts.at(-1)).toBe(256);
    rpc.notify("unsubscribe", {});
    expect(fail).toHaveBeenCalledTimes(2);
    expect(completions).toHaveLength(258);
    for (const complete of completions) complete();
    expect(counts.at(-1)).toBe(0);
    expect(Math.min(...counts)).toBe(0);
    expect(Math.max(...counts)).toBe(256);
    expect(socket.bufferedAmount).toBe(0);
    rpc.notify("unsubscribe", {});
    vi.advanceTimersByTime(20);
    expect(counts.at(-1)).toBe(1);
    expect(fail).toHaveBeenCalledTimes(2);
  });
});

test("gateway disposal clears queued and blocked counts and suppresses late callbacks", () => {
  withBlockedWrites(({ rpc, heartbeat, fail, completions, counts, socket }) => {
    const sent = vi.fn();
    for (let i = 0; i < 254; i++) rpc.notify("unsubscribe", {}, undefined, sent);
    heartbeat();
    heartbeat();
    expect(counts.at(-1)).toBe(256);
    expect(completions).toHaveLength(1);
    expect(sent).toHaveBeenCalledTimes(1);
    rpc.dispose();
    expect(counts.at(-1)).toBe(0);
    const samples = counts.length;
    for (const complete of completions) {
      complete(new Error("Synthetic late failure"));
      complete();
    }
    rpc.notify("unsubscribe", {}, undefined, sent);
    vi.advanceTimersByTime(10_000);
    expect(counts).toHaveLength(samples);
    expect(completions).toHaveLength(1);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(fail).not.toHaveBeenCalled();
    expect(socket.listenerCount("message")).toBe(0);
    expect(socket.listenerCount("ping")).toBe(0);
    expect(socket.listenerCount("pong")).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

class Socket extends EventEmitter {
  bufferedAmount = 0;
  send(_text: string, done: (error?: Error) => void): void {
    this.bufferedAmount = 500;
    done();
  }
  pong(_data: Uint8Array, _mask: boolean, done: (error?: Error) => void): void {
    this.bufferedAmount += 32;
    done();
  }
  close(): void {}
  terminate(): void {}
}
test("gateway production samples retain enqueue high-water and buffered writes including pong", () => {
  vi.useFakeTimers();
  const diagnostics = channel("agent-gateway.gateway.outbound");
  const aggregate = emptyQueueAggregate();
  const sample = (value: unknown): void => addQueueSample(aggregate, value);
  diagnostics.subscribe(sample);
  const socket = new Socket();
  const rpc = startAgentAhp({
    socket,
    current: () => true,
    fail: () => {
      throw new Error("Unexpected scheduler failure");
    },
    notification() {},
    capacity() {},
  });
  try {
    rpc.notify("unsubscribe", {});
    rpc.notify("unsubscribe", {});
    rpc.notify("unsubscribe", {});
    expect(aggregate.maximumPending).toBe(2);
    expect(aggregate.maximumBufferedBytes).toBe(500);
    expect(aggregate.maximumTotalBytes).toBe(500 + aggregate.maximumQueuedBytes);
    socket.emit("ping", Buffer.alloc(1));
    expect(aggregate.maximumBufferedBytes).toBe(532);
    vi.advanceTimersByTime(30);
    expect(aggregate.samples).toBeGreaterThan(4);
  } finally {
    rpc.dispose();
    diagnostics.unsubscribe(sample);
    vi.useRealTimers();
  }
});

test("gateway diagnostics have no extra socket reads without a subscriber", () => {
  const diagnostics = channel("agent-gateway.gateway.outbound");
  expect(diagnostics.hasSubscribers).toBe(false);
  const socket = new Socket();
  const read = vi.fn(() => 0);
  Object.defineProperty(socket, "bufferedAmount", { get: read, set() {} });
  const rpc = startAgentAhp({
    socket,
    current: () => true,
    fail() {},
    notification() {},
    capacity() {},
  });
  try {
    rpc.notify("unsubscribe", {});
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    rpc.dispose();
  }
  expect(read).toHaveBeenCalledTimes(2);
});

test("gateway high-water includes writes awaiting completion after leaving the FIFO", () => {
  vi.useFakeTimers();
  const diagnostics = channel("agent-gateway.gateway.outbound");
  const aggregate = emptyQueueAggregate();
  const sample = (value: unknown): void => addQueueSample(aggregate, value);
  diagnostics.subscribe(sample);
  const socket = new Socket();
  const completions: ((error?: Error) => void)[] = [];
  socket.send = (_text, done) => {
    socket.bufferedAmount += 64;
    completions.push(done);
  };
  const rpc = startAgentAhp({
    socket,
    current: () => true,
    fail: vi.fn(),
    notification() {},
    capacity() {},
  });
  try {
    rpc.notify("unsubscribe", {});
    vi.advanceTimersByTime(20);
    rpc.notify("unsubscribe", {});
    vi.advanceTimersByTime(20);
    rpc.notify("unsubscribe", {});
    expect(completions).toHaveLength(3);
    expect(aggregate.maximumPending).toBe(3);
    expect(aggregate.maximumBufferedBytes).toBe(192);
    for (const complete of completions) complete();
    rpc.notify("unsubscribe", {});
    expect(aggregate.maximumPending).toBe(3);
  } finally {
    rpc.dispose();
    diagnostics.unsubscribe(sample);
    vi.useRealTimers();
  }
});
