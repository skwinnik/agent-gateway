import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { client, failure } from "./client";
import { testHost } from "../runtimes/test-host";
test.each([
  ["full", "ok"],
  ["wrong", "protocol_error"],
  ["bad", "protocol_error"],
  ["flood", "output_limit"],
  ["stderr-flood", "output_limit"],
  ["many", "output_limit"],
  ["hang", "timeout"],
  ["auth", "auth_required"],
  ["v2", "incompatible_version"],
])("live initialize %s", async (MODE, expected) => {
  const host = testHost(),
    TRACE = join(host.home, "log");
  const live = client(
    host,
    {
      command: process.execPath,
      args: [join(import.meta.dirname, "fixture.ts")],
      env: { MODE, TRACE },
    },
    host.home,
  );
  try {
    const result = await live
      .setup(() => live.initialize(), MODE === "hang" ? 300 : 2500)
      .then(() => "ok", failure);
    expect(result).toBe(expected);
    expect(JSON.parse(readFileSync(TRACE, "utf8").split("\n")[0])).toMatchObject({
      method: "initialize",
      params: {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: "agent-gateway-daemon" },
      },
    });
  } finally {
    await live.close();
  }
});
import { steeringSupport } from "./client";
test("advertisement and fallback evidence must agree", () => {
  const agentInfo = { name: "@agentclientprotocol/codex-acp", version: "2.18.0" };
  for (const steering of [
    undefined,
    {},
    { supported: false },
    { supported: true, idleBehavior: "startedNewTurn" },
  ])
    expect(steeringSupport({ agentInfo, _meta: { steering } })).toBe(false);
  expect(
    steeringSupport({
      agentInfo: { ...agentInfo, version: "2.19.0" },
      _meta: { steering: { supported: true } },
    }),
  ).toBe(false);
  expect(
    steeringSupport({ _meta: { steering: { supported: true, idleBehavior: "promptRequired" } } }),
  ).toBe(true);
});

import { agentFixture } from "./test-agent";
import { Prompt } from "./prompt";
import type { Progress } from "@agent-gateway/protocol";

async function observe(input: string, mode = "full") {
  const { pool, start, watch, trace, signal } = agentFixture(mode);
  const records = watch(),
    events: Progress[] = [];
  const live = await pool.prepare(start, signal);
  const prompt = new Prompt(live, (e) => events.push(e));
  const result = prompt.run(input);
  return { start, prompt, result, records, trace, events, live };
}
test("observes unbatched text and safe tools before normal transcript coalescing", async () => {
  const { records, result, events } = await observe("stream");
  await result;
  const updates = records.filter((r) => r.operation === "session/update");
  expect(updates.flatMap((r) => r.data.text ?? [])).toEqual([
    "first",
    " part",
    "second",
    "third",
    "!",
  ]);
  expect(updates.filter((r) => r.data.toolCallId).map((r) => r.data.status)).toEqual([
    "in_progress",
    "completed",
  ]);
  expect(events.filter((e) => e.kind === "text").map((e) => e.text)).toEqual([
    "first part",
    "second",
    "third!",
  ]);
  expect(JSON.stringify(records)).not.toMatch(/SECRET|foreign/);
  expect(records.at(-1)).toMatchObject({
    operation: "session/prompt",
    phase: "response",
    data: { reason: "end_turn" },
  });
});
test("reverse decisions with colliding request IDs stay scoped by initiator", async () => {
  const { prompt, result, records, events } = await observe("allow", "collision");
  const requests = () => events.filter((e) => e.kind === "permission");
  await expect.poll(requests).toHaveLength(2);
  const [first, second] = requests();
  prompt.decide(second.permission.permissionId, "no2");
  prompt.decide(first.permission.permissionId, "yes1");
  await result;
  const agent = records.filter((r) => r.initiator === "agent");
  const daemon = records.filter((r) => r.operation === "session/prompt");
  expect(agent.map((r) => r.rpcId)).toEqual([daemon[0].rpcId, "tool-2", "tool-2", daemon[0].rpcId]);
  expect(agent.slice(2).map((r) => r.data.optionId)).toEqual(["no2", "yes1"]);
  expect(daemon.map((r) => r.phase)).toEqual(["request", "response"]);
  expect(JSON.stringify(records)).not.toContain("SECRET");
});
test("steering, cancellation, final update and safe failures", async () => {
  const { prompt, result, records, live, start, events } = await observe("wait", "codex");
  await expect.poll(() => events.length).toBe(1);
  prompt.steer({
    owner: start.owner,
    session: live.binding,
    inputId: crypto.randomUUID(),
    text: "please",
    deadline: start.deadline,
  });
  await expect.poll(() => records.at(-1)?.data.outcome).toBe("injected");
  prompt.cancel();
  await result;
  expect(records.slice(-3).map((r) => r.operation)).toEqual([
    "session/cancel",
    "session/update",
    "session/prompt",
  ]);
  expect(records.at(-1)?.data.reason).toBe("cancelled");
  const failed = await observe("auth");
  await failed.result;
  expect(failed.records.at(-1)).toMatchObject({
    phase: "error",
    data: { outcome: "auth_required", omitted: true },
  });
  expect(JSON.stringify(failed.records)).not.toContain("SECRET");
});
test("concurrent spoofed Pi sessions expose only their own external ACP traffic", async () => {
  const { pool, start, watch, signal, trace } = agentFixture("spoof");
  const other = {
    ...start,
    owner: { ...start.owner, turnId: crypto.randomUUID(), conversationId: crypto.randomUUID() },
  };
  const a = watch(),
    b = watch(other.owner);
  const [one, two] = await Promise.all([pool.prepare(start, signal), pool.prepare(other, signal)]);
  expect(one.evidence.agentInfo?.name).toBe("agent-gateway-pi");
  await Promise.all([
    new Prompt(one, () => {}).run("stream"),
    new Prompt(two, () => {}).run("private second"),
  ]);
  expect(a.every((r) => r.source === "acp" && r.processId === one.live.trace?.processId)).toBe(
    true,
  );
  expect(b.every((r) => r.source === "acp" && r.processId === two.live.trace?.processId)).toBe(
    true,
  );
  expect(JSON.stringify(a)).not.toMatch(/foreign|SECRET|private second/);
  expect(JSON.stringify(b)).not.toContain("first");
  expect(JSON.stringify(trace())).not.toMatch(/headers|provider|settings/);
});
test("session load replay is distinguished from new output", async () => {
  const { pool, start, watch, signal } = agentFixture("load");
  const records = watch();
  const first = await pool.prepare(start, signal);
  pool.release(start.owner.conversationId, true);
  const next = await pool.prepare({ ...start, session: first.binding }, signal);
  const events: Progress[] = [];
  await new Prompt(next, (e) => events.push(e)).run("new");
  expect(records.find((r) => r.data.text === "SECRET-REPLAY")?.data.replay).toBe(true);
  expect(JSON.stringify(events)).not.toContain("REPLAY");
  expect(records.find((r) => r.data.text?.includes("new"))?.data.replay).toBeUndefined();
});
