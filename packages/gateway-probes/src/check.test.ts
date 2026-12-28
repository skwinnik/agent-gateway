import { expect, test } from "vite-plus/test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseOrigin } from "./check.ts";
import { isRevision } from "./index.ts";

test("probe origin and revision boundaries accept only exact inputs", () => {
  expect(parseOrigin("http://127.0.0.1:8080/")).toBe("http://127.0.0.1:8080");
  expect(isRevision("a".repeat(40))).toBe(true);
  for (const value of [
    "http://127.0.0.1:8080/path",
    "http://user@127.0.0.1",
    " http://127.0.0.1",
    7,
  ])
    expect(() => parseOrigin(value)).toThrow();
  for (const value of ["A".repeat(40), "a".repeat(39), null]) expect(isRevision(value)).toBe(false);
});

test("lookup child rejects environment and arguments without its IPC channel", () => {
  const entry = fileURLToPath(new URL("./dns-entry.ts", import.meta.url));
  const result = spawnSync(process.execPath, [entry, "example.test"], {
    env: { AGENT_GATEWAY_LOOKUP_CHILD: "1" },
    timeout: 1000,
    encoding: "utf8",
  });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toMatch(/Lookup channel unavailable/);
});
