import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { createHostLifecycle } from "../apps/agent-host/src/tunnel-supervisor.ts";
import { publishOwnedJob, chatURI, sessionURI } from "./fixtures/host-observation-job.ts";
import type { ObservationPublisher } from "./fixtures/host-observation-job.ts";
import { record } from "./fixtures/host-tunnel-process.ts";
import { assertPartial, assertPending, snapshotState } from "./fixtures/host-observation-peer.ts";

type Source = ObservationPublisher & { snapshot(channel: string): unknown };
function source(value: unknown): value is Source {
  return (
    record(value) &&
    [value.setRoot, value.addSession, value.dispatch, value.patchSummary, value.snapshot].every(
      (member) => typeof member === "function",
    )
  );
}
test("real lifecycle passes one process source from local execution to transport and closes it", async () => {
  let starts = 0;
  let closes = 0;
  let owned: unknown;
  let transported: unknown;
  const host = createHostLifecycle({
    report() {},
    execution: {
      start(value?: unknown) {
        starts++;
        owned = value;
        assert.ok(
          source(value),
          "Production lifecycle must supply the process-owned observation source",
        );
        const publication = publishOwnedJob(value, "unknown");
        assertPending(snapshotState(value.snapshot(sessionURI(0)), sessionURI(0)));
        assertPartial(snapshotState(value.snapshot(chatURI(0)), chatURI(0)));
        for (let progress = 1; progress <= 600; progress++) publication.tick(progress);
        const terminal = snapshotState(value.snapshot(chatURI(0)), chatURI(0));
        assert.equal(terminal.activeTurn, undefined);
        assert.deepEqual(
          snapshotState(value.snapshot(sessionURI(0)), sessionURI(0)).inputNeeded,
          [],
        );
        return {
          async close() {
            closes++;
          },
          terminate() {
            assert.fail("No forced termination");
          },
        };
      },
    },
    async attempt(_signal, _events, value?: unknown) {
      transported = value;
      return { retry: false, reason: "configuration" };
    },
  });
  try {
    assert.equal(starts, 1);
    assert.equal(transported, owned, "Attempts borrow the exact owner source");
  } finally {
    await host.stop();
  }
  assert.equal(closes, 1);
  assert.ok(source(owned));
  const closedSource = owned;
  assert.throws(() => closedSource.snapshot(chatURI(0)), /closed/i);
});
