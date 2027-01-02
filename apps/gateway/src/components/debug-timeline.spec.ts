import { test, expect } from "vite-plus/test";
import { appendEvidence, emptyTimeline } from "./debug-timeline";
test("older events are marked lost under either entry or byte pressure", () => {
  let t = emptyTimeline;
  for (let i = 1; i <= 320; i++)
    t = appendEvidence(t, { type: "gap", reason: "loss", conversationId: "chat", sequence: i });
  expect(t.evicted).toBe(true);
  expect(t.rows[0].position).toBe(21);
  for (let i = 1; i <= 10; i++)
    t = appendEvidence(t, {
      type: "exchange",
      conversationId: "chat",
      turnId: "turn",
      sequence: i,
      record: {
        at: 1,
        source: "acp",
        direction: "in",
        phase: "notification",
        operation: "session/update",
        data: { text: "界".repeat(100000) },
      },
    });
  expect(t.bytes).toBeLessThan(2 * 1024 * 1024);
  expect(t.rows).toHaveLength(6);
  expect(emptyTimeline.rows).toHaveLength(0);
});
