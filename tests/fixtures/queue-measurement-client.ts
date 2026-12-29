import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { assertQueueAggregate, queuePhases } from "./queue-measurement.ts";
import type { QueueAggregate, QueuePhase, QueueSide } from "./queue-measurement.ts";
import { record, within } from "./host-tunnel-process.ts";
import type { FixtureProcess } from "./host-tunnel-process.ts";

export const queueMeasurementPreload = resolve("tests/fixtures/queue-measurement-preload.ts");
export type QueueCheckpoint = (phase: QueuePhase) => Promise<QueueAggregate>;
export function queueCheckpoint(process: FixtureProcess, side: QueueSide): QueueCheckpoint {
  let next = 0;
  let busy = false;
  return async (phase) => {
    assert.ok(!busy && phase === queuePhases[next], "Queue phase crossed or repeated");
    busy = true;
    let listener: ((value: unknown) => void) | undefined;
    try {
      const response = new Promise<unknown>((resolveReply, reject) => {
        listener = (value) => {
          if (record(value) && value.queueMeasurement === side) resolveReply(value);
        };
        process.child.on("message", listener);
        process.child.send({ queueCheckpoint: phase, side }, (error) => {
          if (error) reject(error);
        });
      });
      const value = await within(response, 2000, "production queue checkpoint");
      assert.ok(record(value) && value.phase === phase, "Unexpected queue phase response");
      assert.equal(value.error, undefined, String(value.error));
      assertQueueAggregate(value.aggregate);
      const evidence = globalThis.process.env.QUEUE_MEASUREMENT_EVIDENCE;
      if (evidence)
        appendFileSync(evidence, JSON.stringify({ side, phase, ...value.aggregate }) + "\n", {
          mode: 0o600,
        });
      next++;
      return value.aggregate;
    } finally {
      if (listener) process.child.off("message", listener);
      busy = false;
    }
  };
}
