import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

test("copy child rejects environment and path arguments without a private request", () => {
  const entry = fileURLToPath(new URL("./copy-entry.ts", import.meta.url));
  const result = spawnSync(process.execPath, [entry, "/state.sqlite", "/scratch"], {
    env: { AGENT_GATEWAY_COPY_CHILD: "1" },
    timeout: 1000,
    encoding: "utf8",
  });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toMatch(/Copy channel unavailable/);
});
