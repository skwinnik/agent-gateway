import { execFileSync } from "node:child_process";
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
