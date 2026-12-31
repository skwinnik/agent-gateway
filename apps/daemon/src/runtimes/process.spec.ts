import { readFileSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { test, expect } from "vite-plus/test";
import { writePrivate } from "../local";
import { testHost } from "./test-host";
import { launch, resolveRuntime } from "./process";

test("live launches require a valid workspace and retain literal arguments and private settings", async () => {
  const host = testHost(true),
    TRACE = join(host.home, "log");
  const def = {
    command: process.execPath,
    args: [join(import.meta.dirname, "fixture.ts"), "$(exit); x"],
    env: { TRACE, PROFILE: "private-value" },
  };
  writePrivate(host.runtimes, JSON.stringify({ runtimes: { local: def } }));
  for (const path of ["relative", host.runtimes, host.home + "/missing"])
    expect(() => resolveRuntime(host, "local", path)).toThrow("workspace_unavailable");
  expect(() => resolveRuntime(host, "constructor", host.home)).toThrow();
  const { child, close } = launch(host, resolveRuntime(host, "local", host.home), host.home);
  try {
    child.stdin.write("{}\n");
    await once(child.stdout, "data");
    expect(JSON.parse(readFileSync(TRACE, "utf8"))).toMatchObject({
      args: ["$(exit); x"],
      home: host.home,
      profile: "private-value",
    });
  } finally {
    await close();
  }
});
