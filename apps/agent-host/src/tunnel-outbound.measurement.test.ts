import { channel } from "node:diagnostics_channel";
import { expect, test, vi } from "vite-plus/test";
import { createOutbound } from "./tunnel-outbound.ts";
import { addQueueSample, emptyQueueAggregate } from "../../../tests/fixtures/queue-measurement.ts";

test("Host production samples include pending writes, enqueue and buffered socket bytes", () => {
  vi.useFakeTimers();
  const diagnostics = channel("agent-gateway.host.outbound");
  const aggregate = emptyQueueAggregate();
  const sample = (value: unknown): void => addQueueSample(aggregate, value);
  diagnostics.subscribe(sample);
  let buffered = 0;
  let complete: (() => void) | undefined;
  const outbound = createOutbound({
    current: () => true,
    buffered: () => buffered,
    send: (_text, done) => {
      buffered = 500;
      complete = done;
    },
    failed: () => {
      throw new Error("Unexpected scheduler failure");
    },
  });
  try {
    outbound.enqueue({ method: "action" });
    outbound.enqueue({ method: "action" });
    expect(aggregate.maximumPending).toBe(2);
    expect(aggregate.maximumBufferedBytes).toBe(500);
    expect(aggregate.maximumTotalBytes).toBe(500 + outbound.size().bytes);
    complete?.();
    vi.advanceTimersByTime(10);
    expect(aggregate.samples).toBeGreaterThan(4);
  } finally {
    outbound.close();
    diagnostics.unsubscribe(sample);
    vi.useRealTimers();
  }
});

test("Host diagnostics have no extra socket reads without a subscriber", () => {
  const diagnostics = channel("agent-gateway.host.outbound");
  expect(diagnostics.hasSubscribers).toBe(false);
  let reads = 0;
  const outbound = createOutbound({
    current: () => true,
    buffered: () => {
      reads++;
      return 0;
    },
    send: (_text, done) => done(),
    failed() {},
  });
  try {
    outbound.enqueue({ method: "action" });
    expect(reads).toBe(2); // Existing admission and drain checks only.
  } finally {
    outbound.close();
  }
  expect(reads).toBe(2);
});
