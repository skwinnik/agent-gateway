import { expect, test } from "vite-plus/test";
import {
  QueueMeasurement,
  addQueueSample,
  assertQueueAggregate,
  emptyQueueAggregate,
} from "./queue-measurement.ts";
import { assertWirePacing } from "./native-observation-script.ts";

const sample = { pending: 1, queuedBytes: 32, bufferedBytes: 0 };
test("requires nonempty production evidence in each ordered phase", () => {
  const measurement = new QueueMeasurement();
  expect(() => measurement.checkpoint("cold")).toThrow(/Missing nonempty/);
  measurement.sample({ pending: 0, queuedBytes: 0, bufferedBytes: 0 });
  expect(() => measurement.checkpoint("cold")).toThrow(/Missing nonempty/);
  measurement.sample(sample);
  expect(() => measurement.checkpoint("recovery")).toThrow(/phase/);
  expect(measurement.checkpoint("cold").maximumPending).toBe(1);
  expect(() => measurement.checkpoint("recovery")).toThrow(/Missing nonempty/);
  measurement.sample(sample);
  measurement.checkpoint("recovery");
  measurement.sample(sample);
  measurement.checkpoint("detach");
  expect(() => measurement.checkpoint("detach")).toThrow();
});
for (const [label, invalid] of [
  ["257 unsent", { pending: 257, queuedBytes: 32, bufferedBytes: 0 }],
  ["queued bytes", { pending: 2, queuedBytes: 4_194_305, bufferedBytes: 0 }],
  ["socket plus queue", { pending: 2, queuedBytes: 4_194_000, bufferedBytes: 305 }],
  ["socket alone", { pending: 1, queuedBytes: 32, bufferedBytes: 4_194_305 }],
] as const) {
  test(`rejects ${label} even with successful paced wire delivery`, () => {
    assertWirePacing(
      Array.from({ length: 10 }, (_, index) => ({
        message: { jsonrpc: "2.0", method: "unsubscribe", params: {} },
        at: index * 20,
        bytes: 64,
      })),
    );
    const measurement = new QueueMeasurement();
    measurement.sample(invalid);
    measurement.sample(sample);
    expect(() => measurement.checkpoint("cold")).toThrow(/exceed/);
  });
}
test("retains simultaneous total high-water without adding unrelated maxima", () => {
  const aggregate = emptyQueueAggregate();
  addQueueSample(aggregate, { pending: 256, queuedBytes: 4_194_000, bufferedBytes: 304 });
  addQueueSample(aggregate, { pending: 1, queuedBytes: 32, bufferedBytes: 4_194_000 });
  assertQueueAggregate(aggregate);
  expect(aggregate.maximumTotalBytes).toBe(4_194_304);
});
test("invalid diagnostics poison the phase instead of disappearing", () => {
  for (const invalid of [
    null,
    {},
    { ...sample, bufferedBytes: NaN },
    { ...sample, pending: -1 },
    { ...sample, queuedBytes: "32" },
    { ...sample, queuedBytes: Number.MAX_SAFE_INTEGER, bufferedBytes: 1 },
  ]) {
    const measurement = new QueueMeasurement();
    measurement.sample(invalid);
    measurement.sample(sample);
    expect(() => measurement.checkpoint("cold")).toThrow(/Invalid production/);
  }
});
