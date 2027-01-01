import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test, expect } from "vite-plus/test";
import { version } from "../../package.json";
import { testHost } from "./test-host";
import { check } from "./check";

const fixture = join(import.meta.dirname, "fixture.ts");
const launch = (MODE: string) => ({
  command: process.execPath,
  args: [fixture, "a b; $(exit)"],
  env: { MODE, PROFILE: "private-value" },
});
test("one literal initialize request, split UTF-8, no follow-up or leaked settings", async () => {
  const host = testHost(),
    trace = join(host.home, "trace");
  const command = join(host.home, "node with spaces");
  symlinkSync(process.execPath, command);
  const full = launch("full");
  const result = await check(
    host,
    { ...full, command, env: { ...full.env, TRACE: trace } },
    AbortSignal.timeout(3000),
  );
  expect(result).toEqual({
    protocolVersion: 1,
    name: "Tést",
    version: "2.1",
    capabilities: ["loadSession", "image"],
    instructionModes: [],
  });
  expect(JSON.parse(readFileSync(trace, "utf8"))).toEqual({
    request: {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: "agent-gateway-daemon", version },
      },
    },
    args: ["a b; $(exit)"],
    profile: "private-value",
    home: host.home,
  });
  for (const mode of ["minimal", "echo"])
    expect(await check(host, launch(mode), AbortSignal.timeout(3000))).toEqual({
      protocolVersion: 1,
      capabilities: [],
      instructionModes: [],
    });
});
test.each([
  ["early", "protocol_error"],
  ["bad", "protocol_error"],
  ["wrong", "protocol_error"],
  ["v2", "incompatible_version"],
  ["auth", "auth_required"],
  ["flood", "output_limit"],
])("safe failure for %s", async (mode, code) => {
  await expect(check(testHost(), launch(mode), AbortSignal.timeout(3000))).rejects.toMatchObject({
    code,
  });
});
test("spawn failure", async () => {
  await expect(
    check(testHost(), { command: "/missing/runtime" }, AbortSignal.timeout(500)),
  ).rejects.toMatchObject({ code: "launch_failed" });
});
test.each(["timeout", "cancelled"])("reaps helper and leader on %s", async (code) => {
  const host = testHost(),
    TRACE = join(host.dir, "trace");
  const controller = new AbortController();
  const signal = code === "timeout" ? AbortSignal.timeout(800) : controller.signal;
  const pending = check(host, { ...launch("hang"), env: { MODE: "hang", TRACE } }, signal);
  await expect.poll(() => existsSync(TRACE + ".pid")).toBe(true);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code });
  for (const pid of JSON.parse(readFileSync(TRACE + ".pid", "utf8")))
    await expect
      .poll(() => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      })
      .toBe(false);
});

test.each([
  [null, []],
  [{}, ["append"]],
  [{ mode: { override: null } }, ["append"]],
  [{ mode: { override: {} } }, ["append", "replace"]],
] as const)("checks systemPrompt %j in exactly one handshake", async (capability, modes) => {
  const host = testHost();
  const TRACE = join(host.dir, "trace");
  const result = await check(
    host,
    { ...launch("minimal"), env: { TRACE, SYSTEM_PROMPT: JSON.stringify(capability) } },
    AbortSignal.timeout(3000),
  );
  expect(result.instructionModes).toEqual(modes);
  expect(JSON.parse(readFileSync(TRACE, "utf8")).request.method).toBe("initialize");
});
