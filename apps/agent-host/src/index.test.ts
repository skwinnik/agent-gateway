import { execFileSync, spawnSync } from "node:child_process";
import { test, expect } from "vite-plus/test";

test("agent-host help runs directly from TypeScript source", () => {
  const output = execFileSync(process.execPath, ["apps/agent-host/src/index.ts", "--help"], {
    cwd: new URL("../../../", import.meta.url),
    encoding: "utf8",
  });
  expect(output).toContain("agent-host diagnostic scaffold");
});

test("private lookup dispatch requires an inherited IPC channel", () => {
  const child = spawnSync(process.execPath, ["apps/agent-host/src/index.ts"], {
    cwd: new URL("../../../", import.meta.url),
    env: { AGENT_GATEWAY_LOOKUP_CHILD: "1" },
    encoding: "utf8",
    timeout: 1000,
  });
  expect(child.status).toBe(1);
  expect(child.stdout).toBe("");
  expect(child.stderr).toContain("Lookup channel unavailable");
});
