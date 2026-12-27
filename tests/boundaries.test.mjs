import { test, expect } from "vite-plus/test";
import { readFileSync } from "node:fs";

test("standard import restrictions protect application boundaries", () => {
  const config = readFileSync("vite.config.ts", "utf8");
  expect(config).toContain('"no-restricted-imports"');
  for (const app of ["gateway", "agent-host", "telegram", "gateway-admin"]) {
    expect(config).toContain(`@agent-gateway/${app}`);
  }
  expect(config).toContain("**/apps/**");
  for (const app of ["gateway", "agent-host", "telegram", "gateway-admin"]) {
    expect(config).toContain(`**/${app}/**`);
  }
});
