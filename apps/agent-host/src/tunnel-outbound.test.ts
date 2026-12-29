import { afterEach, expect, test, vi } from "vite-plus/test";
import { createOutbound } from "./tunnel-outbound.ts";

afterEach(() => vi.useRealTimers());
test("128 subscriptions and concurrent actions preserve FIFO and sliding-second budgets with heartbeat reserve", async () => {
  vi.useFakeTimers();
  const sent: { at: number; id: unknown }[] = [];
  const failed = vi.fn();
  const queue = createOutbound({
    current: () => true,
    buffered: () => 0,
    send(text, done) {
      const value: unknown = JSON.parse(text);
      sent.push({
        at: Date.now(),
        id: typeof value === "object" && value !== null && "id" in value ? value.id : undefined,
      });
      done();
    },
    failed,
  });
  for (let id = 0; id < 128; id++) expect(queue.enqueue({ id })).toBe(true);
  queue.enqueue({ id: "ping" }, { heartbeat: true });
  await vi.advanceTimersByTimeAsync(2000);
  expect(failed).not.toHaveBeenCalled();
  expect(sent.map((s) => s.id).filter((id) => id !== "ping")).toEqual(
    Array.from({ length: 128 }, (_, i) => i),
  );
  expect(sent[1].id).toBe("ping");
  for (let i = 1; i < sent.length; i++)
    expect(sent[i].at - sent[i - 1].at).toBeGreaterThanOrEqual(10);
  for (const s of sent) {
    const window = sent.filter((x) => x.at >= s.at && x.at < s.at + 1000);
    expect(window.length).toBeLessThanOrEqual(90);
    expect(window.filter((x) => x.id !== "ping").length).toBeLessThanOrEqual(80);
  }
  expect(queue.size()).toEqual({ messages: 0, bytes: 0 });
  queue.close();
});
test("queue and byte reserves, slow consumers, stale work and queue-inclusive deadlines are bounded", async () => {
  vi.useFakeTimers();
  const send = vi.fn((_text: string, done: (error?: Error) => void) => done());
  const failed = vi.fn();
  const queue = createOutbound({ current: () => true, buffered: () => 0, send, failed });
  queue.enqueue({ id: "first" });
  for (let i = 0; i < 254; i++) expect(queue.enqueue({ id: i })).toBe(true);
  expect(queue.enqueue({ id: "ping-1" }, { heartbeat: true })).toBe(true);
  expect(queue.enqueue({ id: "ping-2" }, { heartbeat: true })).toBe(true);
  expect(queue.size().messages).toBe(256);
  expect(queue.enqueue({ id: "overflow" })).toBe(false);
  expect(failed).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(5000);
  expect(send).toHaveBeenCalledOnce();
  const slow = createOutbound({
    current: () => true,
    buffered: () => 4_194_304 - 4096,
    send,
    failed,
  });
  expect(slow.enqueue({ id: "ordinary" })).toBe(false);
  const deadline = createOutbound({ current: () => true, buffered: () => 0, send, failed });
  deadline.enqueue({ id: "first" });
  deadline.enqueue({ id: "expired" }, { deadline: Date.now() + 5 });
  await vi.advanceTimersByTimeAsync(10);
  expect(failed).toHaveBeenCalledTimes(3);
  const stale = createOutbound({ current: () => true, buffered: () => 0, send, failed });
  stale.enqueue({ id: "first" });
  stale.enqueue({ id: "obsolete" }, { valid: () => false });
  stale.enqueue({ id: "closing" });
  stale.close();
  await vi.advanceTimersByTimeAsync(1000);
  expect(send).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});
test("wire limit accepts a session above 64 KiB and rejects above 1 MiB", () => {
  const send = vi.fn();
  const failed = vi.fn();
  const queue = createOutbound({ current: () => true, buffered: () => 0, send, failed });
  expect(queue.enqueue({ value: "x".repeat(70_000) })).toBe(true);
  expect(queue.enqueue({ value: "x".repeat(1_048_576) })).toBe(false);
  expect(send).toHaveBeenCalledOnce();
  expect(failed).toHaveBeenCalledOnce();
});

test("a blocked socket write has a hard deadline even after the queue becomes empty", async () => {
  vi.useFakeTimers();
  const failed = vi.fn();
  const queue = createOutbound({ current: () => true, buffered: () => 0, send() {}, failed });
  queue.enqueue({ id: "blocked" }, { deadline: Date.now() + 50 });
  await vi.advanceTimersByTimeAsync(49);
  expect(failed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(failed).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test("obsolete snapshot replies settle with a bounded error instead of sending stale state", async () => {
  vi.useFakeTimers();
  const sent: unknown[] = [];
  const queue = createOutbound({
    current: () => true,
    buffered: () => 0,
    send(text, done) {
      sent.push(JSON.parse(text));
      done();
    },
    failed() {
      throw new Error("Unexpected queue failure");
    },
  });
  queue.enqueue({ id: "first" });
  let current = true;
  queue.enqueue(
    { id: "subscribe", result: { snapshot: "old" } },
    { valid: () => current, invalid: { id: "subscribe", error: { code: -32008 } } },
  );
  current = false;
  await vi.advanceTimersByTimeAsync(10);
  expect(sent).toEqual([{ id: "first" }, { id: "subscribe", error: { code: -32008 } }]);
  queue.close();
});

test("socket write failure remains a transient network failure", () => {
  const failed = vi.fn();
  const queue = createOutbound({
    current: () => true,
    buffered: () => 0,
    send(_text, done) {
      done(new Error("Synthetic socket write failure"));
    },
    failed,
  });
  expect(queue.enqueue({ id: "write" })).toBe(false);
  expect(failed).toHaveBeenCalledWith("network");
});

test("paced bursts leave room for one dispatch interval of receive coalescing", async () => {
  vi.useFakeTimers();
  const received: number[] = [];
  const failed = vi.fn();
  let first = true;
  const queue = createOutbound({
    current: () => true,
    buffered: () => 0,
    send(_text, done) {
      // A stream can deliver its first write with the next write, while later
      // writes arrive immediately. No frames are lost or reordered.
      if (first) {
        first = false;
        setTimeout(() => received.push(Date.now()), 10);
      } else received.push(Date.now());
      done();
    },
    failed,
  });
  try {
    for (let id = 0; id < 192; id++) queue.enqueue({ id });
    await vi.advanceTimersByTimeAsync(3000);
    expect(received).toHaveLength(192);
    expect(failed).not.toHaveBeenCalled();
    for (const at of received)
      expect(received.filter((time) => time > at - 1000 && time <= at).length).toBeLessThanOrEqual(
        80,
      );
  } finally {
    queue.close();
  }
});

test("delayed socket completions cannot compress a paced burst on delivery", async () => {
  vi.useFakeTimers();
  const received: { at: number; text: string }[] = [];
  const held: { text: string; done: (error?: Error) => void }[] = [];
  const failed = vi.fn();
  let buffering = true;
  const queue = createOutbound({
    current: () => true,
    buffered: () => 0,
    send(text, done) {
      if (buffering) held.push({ text, done });
      else {
        received.push({ at: Date.now(), text });
        done();
      }
    },
    failed,
  });
  try {
    for (let id = 0; id < 192; id++) queue.enqueue({ id });
    await vi.advanceTimersByTimeAsync(150);
    buffering = false;
    for (const write of held) {
      received.push({ at: Date.now(), text: write.text });
      write.done();
    }
    await vi.advanceTimersByTimeAsync(3000);
    expect(received.map((entry) => entry.text)).toEqual(
      Array.from({ length: 192 }, (_, id) => JSON.stringify({ id })),
    );
    expect(failed).not.toHaveBeenCalled();
    for (const entry of received)
      expect(
        received.filter((value) => value.at > entry.at - 1000 && value.at <= entry.at).length,
      ).toBeLessThanOrEqual(80);
  } finally {
    queue.close();
  }
});

test("queued deadlines and close invalidate work behind an unfinished socket write", async () => {
  vi.useFakeTimers();
  const failed = vi.fn();
  const callbacks: (() => void)[] = [];
  const send = vi.fn((_text: string, done: (error?: Error) => void) => callbacks.push(done));
  const queue = createOutbound({ current: () => true, buffered: () => 0, send, failed });
  queue.enqueue({ id: "blocked" });
  queue.enqueue({ id: "earlier-deadline" }, { deadline: Date.now() + 5 });
  await vi.advanceTimersByTimeAsync(5);
  expect(failed).toHaveBeenCalledOnce();
  callbacks[0]?.();
  expect(send).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);

  const closing = createOutbound({ current: () => true, buffered: () => 0, send, failed });
  closing.enqueue({ id: "in-flight" });
  closing.enqueue({ id: "obsolete" });
  closing.close();
  callbacks[1]?.();
  await vi.advanceTimersByTimeAsync(10000);
  expect(send).toHaveBeenCalledTimes(2);
  expect(failed).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
