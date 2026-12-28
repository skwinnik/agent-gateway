import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

test("packed storage library dispatches its private copy child", () => {
  const root = mkdtempSync(join(tmpdir(), "storage-dist-child-"));
  try {
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./dist-dispatch-fixture.ts", import.meta.url)),
        fileURLToPath(new URL("../dist/index.mjs", import.meta.url)),
        join(root, "state"),
      ],
      { env: {}, encoding: "utf8", timeout: 10000 },
    );
    expect(result.status, result.stderr).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
