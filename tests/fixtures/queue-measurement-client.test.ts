import { resolve } from "node:path";
import { expect, test } from "vite-plus/test";
import { launchHostFixture, record, until } from "./host-tunnel-process.ts";
import { queueCheckpoint, queueMeasurementPreload } from "./queue-measurement-client.ts";

test("preload rejects missing production samples without contaminating fixture messages", async () => {
  const child = launchHostFixture(resolve("tests/fixtures/queue-measurement-empty.ts"), [], {}, [
    queueMeasurementPreload,
  ]);
  try {
    await until(
      () => child.messages.some((value) => record(value) && value.fixtureReady === true),
      "empty queue fixture ready",
    );
    const checkpoint = queueCheckpoint(child, "gateway");
    await expect(checkpoint("cold")).rejects.toThrow(/Missing nonempty production queue samples/);
    expect(child.messages).toEqual([{ fixtureReady: true }]);
    expect(child.output()).toBe("");
  } finally {
    await child.stop();
  }
});
