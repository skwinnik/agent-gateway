import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

const entry = fileURLToPath(new URL("./index.ts", import.meta.url));
const fixture = fileURLToPath(new URL("./native-start-fixture.ts", import.meta.url));
const repository = fileURLToPath(new URL("../../../", import.meta.url));

test("native gateway help works outside the repository working directory", () => {
  const cwd = mkdtempSync(join(tmpdir(), "gateway-native-help-"));
  try {
    const result = spawnSync(process.execPath, [entry, "--help"], {
      cwd,
      env: { PATH: process.env.PATH ?? "" },
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Usage:");
    expect(result.stderr).toBe("");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test("native gateway start serves the source revision", () => {
  const cwd = mkdtempSync(join(tmpdir(), "gateway-native-start-"));
  try {
    const revision = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repository,
      encoding: "utf8",
    }).trim();
    const result = spawnSync(process.execPath, [fixture, entry, revision], {
      cwd,
      env: { PATH: process.env.PATH ?? "" },
      encoding: "utf8",
      timeout: 25000,
    });
    expect(result.status, result.stderr).toBe(0);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
