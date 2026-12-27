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

test("main specs and active change specs belong to a business or technical capability", () => {
  for (const root of globSync(["openspec/specs", "openspec/changes/*/specs"])) {
    for (const file of globSync("**/spec.md", { cwd: root })) {
      const path = file.split(sep).join("/");
      expect(path, `${root}/${path}`).toMatch(/^(business|technical)\/.+\/spec\.md$/);
    }
  }
});
