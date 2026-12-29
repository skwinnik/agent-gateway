import { channel } from "node:diagnostics_channel";
import { EventEmitter } from "node:events";
import { expect, test, vi } from "vite-plus/test";
import { startAgentAhp } from "./agent-ahp.ts";
import { addQueueSample, emptyQueueAggregate } from "../../../tests/fixtures/queue-measurement.ts";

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
