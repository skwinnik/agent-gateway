import { execFileSync } from "node:child_process";
import { globSync } from "node:fs";
import { sep } from "node:path";
import { expect, test } from "vite-plus/test";

test("pnpm enforces a 24-hour release delay without toolchain exemptions", () => {
  // Vite+ migrations can add exemptions even when strict mode is enabled.
  const config = JSON.parse(
    execFileSync("pnpm", ["config", "list", "--location", "project", "--json"], {
      encoding: "utf8",
    }),
  );
  expect(config.minimumReleaseAge).toBe(1440);
  expect(config.minimumReleaseAgeStrict).toBe(true);
  expect(config.minimumReleaseAgeExclude ?? []).toEqual([]);
});

test("main and change specs belong to a domain or system capability", () => {
  const specs = globSync(["specs/**/spec.md", "changes/*/specs/**/spec.md"], { cwd: "openspec" });
  for (const spec of specs) {
    const path = spec.split(sep).join("/");
    expect(path).toMatch(/^(?:changes\/[^/]+\/)?specs\/(domain|system)\/.+\/spec\.md$/);
  }
});
