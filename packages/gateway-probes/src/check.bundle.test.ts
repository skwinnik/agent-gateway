import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

test("packed lookup library dispatches its private DNS child", () => {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./dist-dispatch-fixture.ts", import.meta.url)),
      fileURLToPath(new URL("../dist/isolated-lookup.mjs", import.meta.url)),
    ],
    { env: {}, encoding: "utf8", timeout: 10000 },
  );
  expect(result.status, result.stderr).toBe(0);
});
