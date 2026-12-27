import { test, expect } from "vite-plus/test";
import { readFileSync, readdirSync } from "node:fs";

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

test("all Node pack configs bundle both private source packages", async () => {
  for (const app of ["gateway", "agent-host", "telegram"]) {
    const { default: config } = await import(`../apps/${app}/vite.config.mjs`);
    expect(config.pack.deps.alwaysBundle).toEqual([
      "@agent-gateway/gateway-probes",
      "@agent-gateway/process-storage",
    ]);
  }
});
test("gateway dependency closure contains only the two private dependency-free packages", () => {
  const manifest = JSON.parse(readFileSync("apps/gateway/package.json", "utf8"));
  expect(manifest.devDependencies).toEqual({
    "@agent-gateway/gateway-probes": "workspace:*",
    "@agent-gateway/process-storage": "workspace:*",
  });
  expect(manifest.dependencies).toBeUndefined();
  for (const name of ["gateway-probes", "process-storage"]) {
    const shared = JSON.parse(readFileSync(`packages/${name}/package.json`, "utf8"));
    for (const field of [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ])
      expect(shared[field]).toBeUndefined();
    expect(shared.private).toBe(true);
    for (const file of readdirSync(`packages/${name}/src`)) {
      expect(readFileSync(`packages/${name}/src/${file}`, "utf8")).not.toMatch(
        /(?:from|import\s*\()\s*["'][^"']*(?:apps\/|@agent-gateway\/(?:gateway|agent-host|telegram|gateway-admin)(?:["'/]))/,
      );
    }
  }
});
