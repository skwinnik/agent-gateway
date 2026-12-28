import { expect, test } from "vite-plus/test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { root, runDurableCase } from "./enrollment-command.test-helper.ts";

const builtEntry = join(root, "apps/agent-host/dist/index.mjs");

test("single-file built Agent Host help runs without workspace links", () => {
  const isolated = mkdtempSync(join(tmpdir(), "host-help-"));
  try {
    const entry = join(isolated, "index.mjs");
    copyFileSync(builtEntry, entry);
    const child = spawnSync(process.execPath, [entry, "--help"], {
      cwd: isolated,
      timeout: 5000,
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin" },
    });
    expect(child.status).toBe(0);
    expect(child.stdout).toContain("Enrollment: connect");
    expect(child.stdout).toContain("Offline identity: start");
  } finally {
    rmSync(isolated, { recursive: true, force: true });
  }
});

test(
  "single-file built Agent Host preserves identity across offline start",
  { timeout: 30_000 },
  async () => {
    const isolated = mkdtempSync(join(tmpdir(), "host-bundle-"));
    try {
      const entry = join(isolated, "index.mjs");
      copyFileSync(builtEntry, entry);
      await runDurableCase(entry);
    } finally {
      rmSync(isolated, { recursive: true, force: true });
    }
  },
);
