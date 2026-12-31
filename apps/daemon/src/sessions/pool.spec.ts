import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { agentFixture } from "./test-agent";
import { LostContext } from "./pool";
import { failure } from "./client";

test("independent sessions, warm reuse, capacity and optional idle close", async () => {
  const { pool, start, signal, trace } = agentFixture("close", { processes: 2, idle: 200 });
  const first = await pool.prepare(start, signal);
  const second = await pool.prepare(
    { ...start, owner: { ...start.owner, conversationId: crypto.randomUUID() } },
    signal,
  );
  expect(first.binding.sessionId).not.toBe(second.binding.sessionId);
  await expect(
    pool.prepare(
      { ...start, owner: { ...start.owner, conversationId: crypto.randomUUID() } },
      signal,
    ),
  ).rejects.toThrow("busy");
  pool.release(start.owner.conversationId);
  const reused = await pool.prepare({ ...start, session: first.binding }, signal);
  expect(reused.live).toBe(first.live);
  pool.release(start.owner.conversationId);
  await expect.poll(() => trace().some((r) => r.method === "session/close")).toBe(true);
  await pool.close();
  expect(second.live.connection.signal.aborted).toBe(true);
  expect(trace().filter((r) => r.method === "session/new")).toHaveLength(2);
});
test.each(["changed", "missing"])(
  "rejects %s binding evidence before exposing saved context",
  async (mode) => {
    const { pool, start, signal, trace, host, configure } = agentFixture("both");
    const { binding } = await pool.prepare(start, signal);
    pool.release(start.owner.conversationId);
    if (mode === "changed") configure("load");
    else unlinkSync(join(host.dir, "binding-local.json"));
    await expect(pool.prepare({ ...start, session: binding }, signal)).rejects.toBeInstanceOf(
      LostContext,
    );
    expect(trace().map((r) => r.method)).toEqual(["initialize", "session/new"]);
  },
);
test.each([
  ["both", "resume"],
  ["resume", "resume"],
  ["load", "load"],
  ["full", "lost"],
  ["missing", "lost"],
  ["transient", "agent_error"],
  ["auth-load", "auth_required"],
  ["auth-new", "auth_required"],
])("native setup with %s", async (mode, result) => {
  const { pool, start, signal, trace } = agentFixture(mode);
  const attempt = async () => {
    const first = await pool.prepare(start, signal);
    pool.release(start.owner.conversationId, true);
    const next = await pool.prepare({ ...start, session: first.binding }, signal);
    expect(next.binding).toEqual(first.binding);
    return trace()
      .find((r) => r.method === "session/resume" || r.method === "session/load")
      .method.split("/")[1];
  };
  expect(await attempt().catch((e) => (e instanceof LostContext ? "lost" : failure(e)))).toBe(
    result,
  );
  expect(trace().some((r) => r.method === "session/prompt" || r.method === "session/close")).toBe(
    false,
  );
  if (mode === "load")
    await expect
      .poll(() => trace().find((r) => r.id === "tool-3")?.result?.outcome)
      .toEqual({ outcome: "cancelled" });
});
test.each(["codex", "claude", "unknown", "full"])(
  "uses only the live %s adapter's support",
  async (mode) => {
    const { pool, start, signal } = agentFixture(mode);
    const result = await pool.prepare(start, signal);
    expect(result.evidence.compatible).toBe(mode === "codex" || mode === "claude");
    expect(result.evidence.agentInfo?.version).toBeTruthy();
  },
);
