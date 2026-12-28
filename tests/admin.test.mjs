import { test, expect } from "vite-plus/test";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

function read(path) {
  expect(existsSync(path), `Required source file: ${path}`).toBe(true);
  return readFileSync(path, "utf8");
}

async function standalone() {
  const source = read("apps/gateway-admin/vite.config.mjs");
  expect(source).toMatch(/["']@agent-gateway\/admin-ui["']/);
  // Report incomplete extraction as an assertion, never a module-loader failure.
  const loaded = await import("../apps/gateway-admin/vite.config.mjs").catch(() => null);
  expect(loaded, "Standalone configuration must load from shared package sources").not.toBeNull();
  const plugins = (
    await Promise.all((loaded.default.plugins ?? []).map((plugin) => Promise.resolve(plugin)))
  )
    .flat(Infinity)
    .filter(Boolean);
  const transforms = plugins.filter((plugin) => plugin.transformIndexHtml);
  expect(
    transforms.length,
    "Standalone must statically transform the shared markup",
  ).toBeGreaterThan(0);
  let html = read("apps/gateway-admin/index.html");
  for (const plugin of transforms) {
    const hook = plugin.transformIndexHtml;
    const transform = typeof hook === "function" ? hook : hook.handler;
    expect(typeof transform).toBe("function");
    const result = await transform(html, {
      path: "/index.html",
      filename: resolve("apps/gateway-admin/index.html"),
    });
    if (typeof result === "string") html = result;
    else if (result?.html) html = result.html;
    // Standalone needs no injected administrative script tags.
    if (Array.isArray(result) || result?.tags)
      expect(JSON.stringify(Array.isArray(result) ? result : result.tags)).not.toMatch(
        /script|admin\.js|api\/admin/,
      );
  }
  return html;
}

function files(directory) {
  expect(existsSync(directory), `Required source directory: ${directory}`).toBe(true);
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !/(?:^|\/)(?:node_modules|dist)\//.test(path))
    .filter((path) => /\.(?:m?js|ts|html|css|svg|json)$/.test(path));
}

test("admin entry clearly describes its nonprivileged scaffold", async () => {
  const html = await standalone();
  expect(html).toContain('<html lang="en">');
  expect(html).toContain('<h1 id="title">Gateway Admin</h1>');
  expect(html.split('<div class="art"')[0]).toContain("Administration is not implemented");
  expect(html).toContain("Administration is not implemented");
  expect(html).toContain('name="viewport"');
  expect(html).toContain('<main id="main">');
  expect(html).not.toMatch(/<form|<input|https?:\/\//);
});
test("admin development and preview bind only to loopback", async () => {
  read("apps/gateway-admin/vite.config.mjs");
  const loaded = await import("../apps/gateway-admin/vite.config.mjs").catch(() => null);
  expect(loaded, "Loopback configuration must load from source").not.toBeNull();
  const config = loaded.default;
  expect(config.server.host).toBe("127.0.0.1");
  expect(config.preview.host).toBe("127.0.0.1");
  expect(config.server.strictPort).toBe(true);
  expect(config.preview.strictPort).toBe(true);
  const manifest = JSON.parse(read("apps/gateway-admin/package.json"));
  expect(manifest.scripts).toEqual({
    build: "vp build",
    dev: "vp dev --host 127.0.0.1",
    start: "vp preview --host 127.0.0.1",
  });
});

test("admin has no storage dependency or database access", async () => {
  const manifest = JSON.parse(read("apps/gateway-admin/package.json"));
  expect(JSON.stringify(manifest)).not.toMatch(/process-storage|sqlite/);
  const html = await standalone();
  expect(html).not.toMatch(/process-storage|node:sqlite|indexedDB|fetch\(/);
});

test("standalone transformation sends no administrative JavaScript or browser privileges", async () => {
  const html = await standalone();
  expect(html).not.toMatch(/<script\b|\son\w+\s*=|javascript:|<button\b|api\/admin|admin\.js/i);
  expect(html).not.toMatch(
    /fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|navigator\.sendBeacon|indexedDB|localStorage|sessionStorage|document\.cookie|Cf-Access|Authorization/i,
  );
  for (const file of files("apps/gateway-admin")) {
    expect(read(file)).not.toMatch(
      /process-storage|node:sqlite|indexedDB|localStorage|sessionStorage|document\.cookie/,
    );
  }
});

test("shared source alone exports markup, CSS, SVG and browser resource strings", async () => {
  const manifest = JSON.parse(read("packages/admin-ui/package.json"));
  expect(manifest.exports?.["."]).toMatch(/^\.\/src\/[^?#]+\.m?js$/);
  read(`packages/admin-ui/${manifest.exports["."]}`);
  expect(existsSync("packages/admin-ui/src")).toBe(true);
  const directory = mkdtempSync(join(tmpdir(), "admin-ui-source-"));
  try {
    cpSync("packages/admin-ui/src", join(directory, "src"), { recursive: true });
    cpSync("packages/admin-ui/package.json", join(directory, "package.json"));
    const resources = await import(
      pathToFileURL(join(directory, manifest.exports["."])).href
    ).catch(() => null);
    expect(
      resources,
      "Copied source exports must load without dist, loaders or dependencies",
    ).not.toBeNull();
    const strings = [];
    function collect(value, key = "") {
      if (typeof value === "string") strings.push({ key, value });
      else if (value && typeof value === "object")
        for (const [name, entry] of Object.entries(value)) collect(entry, `${key}/${name}`);
    }
    collect(resources);
    const text = strings.map(({ value }) => value).join("\n");
    expect(text).toContain('<h1 id="title">Gateway Admin</h1>');
    expect(text).toContain("Administration is not implemented");
    expect(text).toContain("--paper:");
    expect(text).toContain("#f4f1e9");
    expect(text).toContain("#253bc6");
    expect(text).toContain("prefers-reduced-motion");
    expect(text).toContain(":focus-visible");
    expect(text).toContain("<svg");
    expect(text).toContain('viewBox="0 0 40 40"');
    expect(
      strings.some(({ key, value }) => /(?:\.js|script)/i.test(key) && value.trim().length > 0),
      "The shared package owns the browser script resource",
    ).toBe(true);
    const html = await standalone();
    expect(
      strings.some(({ value }) => value.includes('<h1 id="title">') && html.includes(value)),
      "Vite uses the package's standalone markup string",
    ).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("shared markup, styling, SVG and browser sources have no application-owned copies", () => {
  for (const app of ["gateway", "gateway-admin"]) {
    for (const file of files(`apps/${app}`)) {
      if (!/\.(?:m?js|ts|html|css|svg)$/.test(file)) continue;
      expect(read(file)).not.toMatch(
        /<h1 id=["']title|class=["']arch arch-|--paper\s*:|viewBox=["']0 0 40 40|document\.(?:querySelector|getElementById)|window\.addEventListener/,
      );
    }
  }
  expect(existsSync("apps/gateway-admin/src/style.css")).toBe(false);
  expect(existsSync("apps/gateway-admin/src/gate.svg")).toBe(false);
});
