// Fixture-only subscriber. Never imported by a production entry or peer implementation.
import { channel } from "node:diagnostics_channel";
import { QueueMeasurement, queueSides } from "./queue-measurement.ts";

for (const side of queueSides) {
  const measurement = new QueueMeasurement();
  const diagnostics = channel(`agent-gateway.${side}.outbound`);
  const sample = (value: unknown): void => measurement.sample(value);
  diagnostics.subscribe(sample);
  process.on("message", (value: unknown) => {
    if (
      value === null ||
      typeof value !== "object" ||
      !("queueCheckpoint" in value) ||
      !("side" in value) ||
      value.side !== side
    )
      return;
    let reply: unknown;
    try {
      reply = {
        queueMeasurement: side,
        phase: value.queueCheckpoint,
        aggregate: measurement.checkpoint(value.queueCheckpoint),
      };
      if (value.queueCheckpoint === "detach") diagnostics.unsubscribe(sample);
    } catch (error) {
      reply = {
        queueMeasurement: side,
        phase: value.queueCheckpoint,
        error: error instanceof Error ? error.message : "Invalid queue checkpoint",
      };
    }
    if (process.connected) process.send?.(reply);
  });
  process.once("disconnect", () => diagnostics.unsubscribe(sample));
}
