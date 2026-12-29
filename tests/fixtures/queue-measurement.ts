import assert from "node:assert/strict";

export const queueSides = ["gateway", "host"] as const;
export type QueueSide = (typeof queueSides)[number];
export const queuePhases = ["cold", "recovery", "detach"] as const;
export type QueuePhase = (typeof queuePhases)[number];
export type QueueSample = { pending: number; queuedBytes: number; bufferedBytes: number };
export type QueueAggregate = {
  samples: number;
  maximumPending: number;
  maximumQueuedBytes: number;
  maximumBufferedBytes: number;
  maximumTotalBytes: number;
};
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
export function emptyQueueAggregate(): QueueAggregate {
  return {
    samples: 0,
    maximumPending: 0,
    maximumQueuedBytes: 0,
    maximumBufferedBytes: 0,
    maximumTotalBytes: 0,
  };
}
export function addQueueSample(aggregate: QueueAggregate, value: unknown): void {
  assert.ok(
    record(value) &&
      count(value.pending) &&
      count(value.queuedBytes) &&
      count(value.bufferedBytes) &&
      count(value.queuedBytes + value.bufferedBytes),
    "Invalid production queue sample",
  );
  aggregate.samples++;
  aggregate.maximumPending = Math.max(aggregate.maximumPending, value.pending);
  aggregate.maximumQueuedBytes = Math.max(aggregate.maximumQueuedBytes, value.queuedBytes);
  aggregate.maximumBufferedBytes = Math.max(aggregate.maximumBufferedBytes, value.bufferedBytes);
  aggregate.maximumTotalBytes = Math.max(
    aggregate.maximumTotalBytes,
    value.queuedBytes + value.bufferedBytes,
  );
}
export function assertQueueAggregate(value: unknown): asserts value is QueueAggregate {
  assert.ok(
    record(value) &&
      count(value.samples) &&
      count(value.maximumPending) &&
      count(value.maximumQueuedBytes) &&
      count(value.maximumBufferedBytes) &&
      count(value.maximumTotalBytes),
    "Invalid production queue aggregate",
  );
  assert.ok(
    value.samples > 0 && value.maximumPending > 0 && value.maximumQueuedBytes > 0,
    "Missing nonempty production queue samples",
  );
  assert.ok(value.maximumPending <= 256, "Production pending queue exceeds 256");
  assert.ok(value.maximumTotalBytes <= 4_194_304, "Production queued + socket bytes exceed 4 MiB");
  assert.ok(
    value.maximumTotalBytes >= Math.max(value.maximumQueuedBytes, value.maximumBufferedBytes),
    "Inconsistent production byte accounting",
  );
}
export class QueueMeasurement {
  private phase = 0;
  private aggregate = emptyQueueAggregate();
  private invalid = false;
  sample(value: unknown): void {
    if (this.phase === queuePhases.length) return;
    try {
      addQueueSample(this.aggregate, value);
    } catch {
      this.invalid = true;
    }
  }
  checkpoint(phase: unknown): QueueAggregate {
    assert.equal(phase, queuePhases[this.phase], "Queue phase crossed or repeated");
    assert.ok(this.phase < queuePhases.length && !this.invalid, "Invalid production measurement");
    assertQueueAggregate(this.aggregate);
    const result = this.aggregate;
    this.aggregate = emptyQueueAggregate();
    this.phase++;
    return result;
  }
}
