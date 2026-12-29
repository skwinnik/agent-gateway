import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { createHostObservation } from "../apps/agent-host/src/host-observation.ts";
import { publishOwnedJob } from "./fixtures/host-observation-job.ts";
import { record } from "./fixtures/host-tunnel-process.ts";

test("capacity publication has exactly 128 true subscriptions and becomes idle without deletion", () => {
  const source = createHostObservation();
  try {
    const publication = publishOwnedJob(source, "capacity");
    const catalogue = source.catalogue();
    const activeChats = catalogue.flatMap((s) => s.chats?.filter((c) => (c.status ?? 0) & 8) ?? []);
    assert.equal(1 + catalogue.length + activeChats.length, 128);
    for (let progress = 1; progress <= 600; progress++) publication.tick(progress);
    assert.equal(source.catalogue().length, catalogue.length, "Completion preserves catalogue");
    for (const summary of source.catalogue()) {
      assert.equal(summary.status, 1);
      const state = source.snapshot(summary.resource)?.state;
      assert.ok(state);
      assert.deepEqual(state.inputNeeded, []);
      assert.ok(Array.isArray(state.chats));
      for (const member of state.chats) {
        assert.ok(record(member) && typeof member.resource === "string");
        assert.equal(member.status, 1);
        assert.equal(source.snapshot(member.resource)?.state.activeTurn, undefined);
      }
      assert.ok(
        summary.chats?.every((c) => c.status === 1),
        "Idle compact summaries",
      );
    }
  } finally {
    source.close();
  }
});

test("owner source stays pending through tick 449 and resolves autonomously at 450", () => {
  const source = createHostObservation();
  try {
    const publication = publishOwnedJob(source, "compact");
    assert.equal(publication.pending(), 1);
    for (let progress = 1; progress < 450; progress++) {
      publication.tick(progress);
      assert.equal(publication.pending(), 1, `Still pending at tick ${progress}`);
    }
    publication.tick(450);
    assert.equal(publication.pending(), 0);
    assert.ok(source.snapshot("ahp-chat:/owned-0-work")?.state.activeTurn);
    for (let progress = 451; progress <= 600; progress++) publication.tick(progress);
    assert.equal(publication.pending(), 0);
    assert.equal(source.snapshot("ahp-chat:/owned-0-work")?.state.activeTurn, undefined);
  } finally {
    source.close();
  }
});
