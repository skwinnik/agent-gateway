import { test, expect } from "vite-plus/test";
import { existsSync, readFileSync, readdirSync } from "node:fs";

function read(path) {
  expect(existsSync(path), `Required source file: ${path}`).toBe(true);
  return readFileSync(path, "utf8");
}

function sources(directory) {
  expect(existsSync(directory), `Required source directory: ${directory}`).toBe(true);
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${entry.parentPath}/${entry.name}`);
}

test("standard import restrictions protect application boundaries", () => {
  const config = read("vite.config.ts");
  expect(config).toContain('"no-restricted-imports"');
  for (const app of ["gateway", "agent-host", "telegram", "gateway-admin"]) {
    expect(config).toContain(`@agent-gateway/${app}`);
  }
  expect(config).toContain("**/apps/**");
  for (const app of ["gateway", "agent-host", "telegram", "gateway-admin"]) {
    expect(config).toContain(`**/${app}/**`);
  }
});

test("Node pack configs bundle exactly their required dependencies", async () => {
  for (const app of ["gateway", "agent-host", "telegram"]) {
    read(`apps/${app}/vite.config.mjs`);
    const { default: config } = await import(`../apps/${app}/vite.config.mjs`);
    expect(config.pack.entry).toEqual(["src/index.mjs"]);
    expect(config.pack.platform).toBe("node");
    expect(config.pack.target).toBe("node24");
    expect(config.pack.format).toBe("esm");
    expect(config.pack.outputOptions.codeSplitting).toBe(false);
    expect(config.pack.sourcemap).toBe(false);
    expect(config.pack.clean).toBe(true);
    expect(config.pack.deps.alwaysBundle).toEqual([
      "@agent-gateway/gateway-probes",
      "@agent-gateway/process-storage",
      ...(app === "gateway" ? ["@agent-gateway/admin-ui", "jose"] : []),
    ]);
  }
});
test("gateway dependency closure contains exactly three private packages and pinned jose", () => {
  const manifest = JSON.parse(read("apps/gateway/package.json"));
  expect(manifest.devDependencies).toEqual({
    "@agent-gateway/gateway-probes": "workspace:*",
    "@agent-gateway/process-storage": "workspace:*",
    "@agent-gateway/admin-ui": "workspace:*",
    jose: "6.3.1",
  });
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"])
    expect(manifest[field]).toBeUndefined();
  for (const name of ["gateway-probes", "process-storage", "admin-ui"]) {
    const shared = JSON.parse(read(`packages/${name}/package.json`));
    for (const field of [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ])
      expect(shared[field]).toBeUndefined();
    expect(shared.private).toBe(true);
    for (const file of sources(`packages/${name}/src`)) {
      expect(read(file)).not.toMatch(
        /(?:from|import\s*\()\s*["'][^"']*(?:apps\/|@agent-gateway\/(?:gateway|agent-host|telegram|gateway-admin)(?:["'/]))/,
      );
    }
  }
});

test("admin UI is a private dependency-free source-exported JavaScript resource library", async () => {
  const manifest = JSON.parse(read("packages/admin-ui/package.json"));
  expect(manifest.name).toBe("@agent-gateway/admin-ui");
  expect(manifest.private).toBe(true);
  expect(manifest.type).toBe("module");
  expect(manifest.scripts).toEqual({ build: "vp pack" });
  for (const field of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ])
    expect(manifest[field]).toBeUndefined();
  expect(manifest.exports?.["."]).toMatch(/^\.\/src\/[^?#]+\.m?js$/);
  read(`packages/admin-ui/${manifest.exports["."]}`);
  const configSource = read("packages/admin-ui/vite.config.mjs");
  expect(configSource).toContain("pack:");
  const loaded = await import("../packages/admin-ui/vite.config.mjs").catch(() => null);
  expect(loaded, "Shared pack configuration must load from source").not.toBeNull();
  const config = loaded.default;
  expect(config.pack).toBeDefined();
  expect(config.pack.entry).toContain(manifest.exports["."].slice(2));
  expect(config.pack.format).toBe("esm");
  expect(config.pack.sourcemap).toBe(false);
  for (const file of sources("packages/admin-ui/src")) {
    const source = read(file);
    expect(source).not.toMatch(
      /process-storage|node:|indexedDB|localStorage|sessionStorage|document\.cookie|process\.env/,
    );
    // Plain JavaScript resource strings remain usable when fixtures copy source only.
    expect(source).not.toMatch(
      /\?(?:raw|url)\b|import\.meta\.(?:glob|env)|readFile|fetch\(["']file:/,
    );
    expect(source).not.toMatch(/(?:from|import\s*\()\s*["'][^"']+\.(?:css|svg|html)["']/);
  }
});

test("applications consume shared UI by package name without sibling source or dist imports", () => {
  const standalone = JSON.parse(read("apps/gateway-admin/package.json"));
  expect(standalone.devDependencies).toEqual({ "@agent-gateway/admin-ui": "workspace:*" });
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"])
    expect(standalone[field]).toBeUndefined();
  for (const app of ["gateway", "agent-host", "telegram", "gateway-admin"]) {
    const files = sources(`apps/${app}`).filter(
      (file) => !/\/(?:node_modules|dist)\//.test(file) && /\.(?:m?js|ts|html|css)$/.test(file),
    );
    for (const file of files) {
      expect(read(file)).not.toMatch(
        /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'][^"']*(?:\.\.\/[^"']*\/(?:src|dist)\/|apps\/|packages\/|@agent-gateway\/[^"']+\/(?:src|dist)\/)/,
      );
    }
    if (["gateway", "gateway-admin"].includes(app)) {
      expect(files.map(read).join("\n")).toMatch(/["']@agent-gateway\/admin-ui["']/);
    }
  }
  expect(JSON.parse(read("apps/gateway/package.json")).scripts.build).toBe("vp pack");
});
