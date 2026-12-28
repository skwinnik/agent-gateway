import { test, expect } from "vite-plus/test";
import { build } from "vite-plus";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

async function standaloneOutput() {
  const result = await build({
    configFile: resolve("apps/gateway-admin/vite.config.ts"),
    root: resolve("apps/gateway-admin"),
    build: { write: false },
  });
  expect(result && typeof result === "object" && "output" in result).toBe(true);
  return result.output;
}

test("standalone build resolves only local React assets and no status graph", async () => {
  const output = await standaloneOutput();
  const names = output.map((item) => item.fileName);
  expect(names).toContain("index.html");
  expect(names.some((name) => name.endsWith(".js"))).toBe(true);
  const html = output.find((item) => item.fileName === "index.html");
  expect(html?.type).toBe("asset");
  const markup = String(html?.source);
  expect(markup).toContain('<div id="root"></div>');
  expect(markup).toContain('rel="icon"');
  expect(markup).toContain("data:image/svg+xml,");
  expect(markup).toMatch(/<script type="module" crossorigin src="\/assets\//);
  expect(markup).not.toContain("/api/admin/status");
  const javascript = output
    .filter((item) => item.type === "chunk")
    .flatMap((item) => Object.keys(item.modules));
  expect(javascript.some((id) => id.endsWith("/packages/admin-ui/src/components.tsx"))).toBe(true);
  expect(javascript.some((id) => id.endsWith("/apps/gateway-admin/src/main.tsx"))).toBe(true);
  expect(javascript).not.toEqual(
    expect.arrayContaining([
      expect.stringMatching(
        /(?:protected-page|gateway-entry|status-client|status-lifecycle|gateway-ssr|build)\.[jt]sx?$/,
      ),
    ]),
  );
  expect(
    javascript.every(
      (id) =>
        !/(?:node_modules\/(?:@agent-gateway\/)?(?:process-storage|gateway-probes)|\/apps\/gateway\/|\/packages\/process-storage\/|\/packages\/gateway-probes\/)/.test(
          id,
        ),
    ),
  ).toBe(true);
  expect(output.some((item) => item.fileName.endsWith(".css"))).toBe(true);
});

test("standalone dev and preview bind to loopback on strict ports", async () => {
  const { default: config } = await import("../apps/gateway-admin/vite.config.ts");
  expect(config.server).toMatchObject({ host: "127.0.0.1", strictPort: true });
  expect(config.preview).toMatchObject({ host: "127.0.0.1", strictPort: true });
  const manifest = JSON.parse(await readFile("apps/gateway-admin/package.json", "utf8"));
  expect(manifest.scripts).toEqual({
    build: "vp build",
    dev: "vp dev --host 127.0.0.1",
    start: "vp preview --host 127.0.0.1",
  });
});
