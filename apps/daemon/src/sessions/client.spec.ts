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
