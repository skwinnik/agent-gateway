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
