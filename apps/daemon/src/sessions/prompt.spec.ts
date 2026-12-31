import { expect, test } from "vite-plus/test";
import { sessionLimits, type Progress } from "@agent-gateway/protocol";
import { agentFixture } from "./test-agent";
import { Prompt } from "./prompt";

async function run(input: string, choice = 3000) {
  const { pool, start, signal, trace } = agentFixture();
  const events: Progress[] = [];
  const prompt = new Prompt(await pool.prepare(start, signal), (event) => events.push(event), {
    ...sessionLimits,
    cancel: 150,
    choice,
  });
  const result = prompt.run(input);
  const reviews = () =>
    events.filter((e) => e.kind === "permission").map((e) => e.permission.permissionId);
  return { events, trace, prompt, result, reviews };
}
test("message IDs, patches and anonymous chunks retain order and exclude unrelated and private output", async () => {
  const { result, events } = await run("stream");
  expect(await result).toEqual({ kind: "stopped", reason: "end_turn" });
  expect(events).toEqual([
    { kind: "text", messageId: "a", text: "first part" },
    { kind: "tool", tool: { toolCallId: "one", title: "Read", status: "in_progress" } },
    { kind: "text", messageId: "b", text: "second" },
    { kind: "tool", tool: { toolCallId: "one", status: "completed" } },
    { kind: "text", text: "third!" },
  ]);
});
test.each(["end_turn", "refusal", "max_tokens", "max_turn_requests", "cancelled"])(
  "retains %s without inventing a reply",
  async (reason) => {
    const { events, result } = await run("empty:" + reason);
    expect(await result).toEqual({ kind: "stopped", reason });
    expect(events).toEqual([]);
  },
);
test("distinguishes provider access and process death", async () => {
  expect(await (await run("auth")).result).toEqual({ kind: "failed", code: "auth_required" });
  const { events, result } = await run("exit");
  expect(await result).toEqual({ kind: "unknown" });
  expect(events[0]).toMatchObject({ text: "partial" });
});
test("decisions correlate in reverse order without exposing raw input", async () => {
  const { reviews, events, trace, prompt, result } = await run("allow");
  await expect.poll(reviews).toHaveLength(2);
  const [first, second] = reviews();
  expect(prompt.decide(first, "yes2")).toBe(false);
  expect(prompt.decide(second, "no2")).toBe(true);
  expect(prompt.decide(second, "yes2")).toBe(false);
  expect(prompt.decide(first, "yes1")).toBe(true);
  await result;
  expect(
    trace()
      .filter((r) => r.result)
      .map((r) => [r.id, r.result.outcome.optionId]),
  ).toEqual([
    ["tool-2", "no2"],
    ["tool-1", "yes1"],
  ]);
  expect(JSON.stringify(events)).not.toContain("SECRET");
});
test.each(["unsafe", "secret"])("%s and expired choices resolve without approval", async (mode) => {
  const { reviews, trace, prompt, result, events } = await run(mode, 80);
  await result;
  expect(reviews()).toHaveLength(1);
  expect(JSON.stringify(events)).not.toContain("PRIVATE-CANARY");
  expect(prompt.decide(reviews()[0], "yes2")).toBe(false);
  expect(
    trace()
      .filter((r) => r.result)
      .map((r) => r.result.outcome.outcome),
  ).toEqual(["cancelled", "cancelled"]);
});
test.each(["allow", "race", "ignore"])(
  "Stop during %s preserves the actual outcome",
  async (input) => {
    const { events, prompt, trace, result } = await run(input);
    await expect.poll(() => events.length).toBeGreaterThan(0);
    prompt.cancel();
    expect(await result).toEqual(
      input === "ignore"
        ? { kind: "unknown" }
        : { kind: "stopped", reason: input === "race" ? "end_turn" : "cancelled" },
    );
    if (input !== "ignore")
      expect(events.at(-1)).toMatchObject({ kind: "tool", tool: { status: "failed" } });
    if (input === "allow")
      await expect
        .poll(() => trace().filter((r) => r.result?.outcome.outcome === "cancelled"))
        .toHaveLength(2);
  },
);
