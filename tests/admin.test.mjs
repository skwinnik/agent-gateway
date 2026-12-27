import { test, expect } from "vite-plus/test";
import { readFileSync } from "node:fs";

test("admin entry clearly describes its nonprivileged scaffold", () => {
  const html = readFileSync("apps/gateway-admin/index.html", "utf8");
  expect(html).toContain('<html lang="en">');
  expect(html).toContain('<h1 id="title">Gateway Admin</h1>');
  expect(html.split('<div class="art"')[0]).toContain("Administration is not implemented");
  expect(html).toContain("Administration is not implemented");
  expect(html).toContain('name="viewport"');
  expect(html).toContain('<main id="main">');
  expect(html).not.toMatch(/<form|<input|https?:\/\//);
});
test("admin development and preview bind only to loopback", async () => {
  const { default: config } = await import("../apps/gateway-admin/vite.config.mjs");
  expect(config.server.host).toBe("127.0.0.1");
  expect(config.preview.host).toBe("127.0.0.1");
  const manifest = JSON.parse(readFileSync("apps/gateway-admin/package.json", "utf8"));
  expect(manifest.scripts).toEqual({
    build: "vp build",
    dev: "vp dev --host 127.0.0.1",
    start: "vp preview --host 127.0.0.1",
  });
});

test("admin has no storage dependency or database access", () => {
  const manifest = JSON.parse(readFileSync("apps/gateway-admin/package.json", "utf8"));
  expect(JSON.stringify(manifest)).not.toMatch(/process-storage|sqlite/);
  const html = readFileSync("apps/gateway-admin/index.html", "utf8");
  expect(html).not.toMatch(/process-storage|node:sqlite|indexedDB|fetch\(/);
});
