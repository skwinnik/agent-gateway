import { test, expect } from "vite-plus/test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { build } from "vite-plus/pack";
import rootConfig from "../vite.config.ts";

const read = (path) => readFileSync(path, "utf8");
const manifest = (path) => JSON.parse(read(`${path}/package.json`));

test("application and package entries are typed ESM boundaries", () => {
  for (const app of ["gateway", "agent-host", "telegram", "gateway-admin"])
    expect(manifest(`apps/${app}`).type).toBe("module");
  for (const name of ["gateway-probes", "process-storage", "admin-ui"])
    expect(manifest(`packages/${name}`).type).toBe("module");
  expect(existsSync("apps/gateway-admin/src/main.tsx")).toBe(true);
});

test("UI build export resolves from the gateway dependency without building it", async () => {
  const gatewayRequire = createRequire(resolve("apps/gateway/package.json"));
  const resolved = gatewayRequire.resolve("@agent-gateway/admin-ui/build");
  expect(resolved).toBe(resolve("packages/admin-ui/src/build.ts"));
  const { buildGatewayResources } = await import(resolved);
  expect(typeof buildGatewayResources).toBe("function");
});

test("Node pack configurations retain one Node 24 ESM entry and dependency closure", async () => {
  const configs = {
    gateway: () => import("../apps/gateway/vite.config.ts"),
    "agent-host": () => import("../apps/agent-host/vite.config.ts"),
    telegram: () => import("../apps/telegram/vite.config.ts"),
  };
  for (const app of ["gateway", "agent-host", "telegram"]) {
    const path = `apps/${app}/vite.config.ts`;
    expect(existsSync(path)).toBe(true);
    expect(existsSync(`apps/${app}/src/index.ts`)).toBe(true);
    const { default: config } = await configs[app]();
    const resolved = typeof config === "function" ? await config() : config;
    expect(resolved.pack.entry).toEqual([
      app === "gateway" ? "src/packed-entry.ts" : "src/index.ts",
    ]);
    if (app !== "telegram") {
      expect(resolved.pack.define["process.env.WS_NO_BUFFER_UTIL"]).toBe('"1"');
      expect(resolved.pack.define["process.env.WS_NO_UTF_8_VALIDATE"]).toBe('"1"');
      const license = read(`apps/${app}/node_modules/ws/LICENSE`);
      expect(resolved.pack.outputOptions.banner).toContain(license);
    }
    expect(resolved.pack.platform).toBe("node");
    expect(resolved.pack.target).toBe("node24");
    expect(resolved.pack.format).toBe("esm");
    expect(resolved.pack.outputOptions.codeSplitting).toBe(false);
    expect(resolved.pack.sourcemap).toBe(false);
    expect(resolved.pack.clean).toBe(true);
    const required = [
      "@agent-gateway/gateway-probes",
      "@agent-gateway/process-storage",
      ...(app === "gateway"
        ? [
            "@agent-gateway/admin-ui",
            "jose",
            "ws",
            "pkijs",
            "asn1js",
            "http-message-sig",
            "structured-headers",
          ]
        : []),
      ...(app === "agent-host"
        ? ["pkijs", "asn1js", "http-message-sig", "structured-headers", "ws"]
        : []),
    ];
    expect([...resolved.pack.deps.alwaysBundle].sort((a, b) => a.localeCompare(b))).toEqual(
      required.sort((a, b) => a.localeCompare(b)),
    );
  }
});

test("private package closure and application boundaries remain explicit", () => {
  const gateway = manifest("apps/gateway");
  expect(gateway.devDependencies).toEqual({
    "@agent-gateway/gateway-probes": "workspace:*",
    "@agent-gateway/process-storage": "workspace:*",
    "@agent-gateway/admin-ui": "workspace:*",
    jose: "6.3.1",
    "http-message-sig": "0.4.0",
    "structured-headers": "2.1.1",
    pkijs: "4.0.1",
    asn1js: "4.1.0",
    ws: "8.23.4",
  });
  expect(manifest("apps/agent-host").devDependencies).toEqual({
    "@agent-gateway/gateway-probes": "workspace:*",
    "@agent-gateway/process-storage": "workspace:*",
    pkijs: "4.0.1",
    asn1js: "4.1.0",
    ws: "8.23.4",
    "http-message-sig": "0.4.0",
  });
  expect(manifest("apps/agent-host").files).toEqual(["dist"]);
  for (const app of ["gateway", "agent-host", "telegram", "gateway-admin"]) {
    const metadata = manifest(`apps/${app}`);
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"])
      expect(metadata[field]).toBeUndefined();
  }
  for (const name of ["gateway-probes", "process-storage", "admin-ui"]) {
    const metadata = manifest(`packages/${name}`);
    expect(metadata.private).toBe(true);
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"])
      expect(metadata[field]).toBeUndefined();
  }
  const config = rootConfig({ mode: "test" });
  const rule = config.lint.rules["no-restricted-imports"];
  expect(rule[0]).toBe("error");
  const patterns = rule[1].patterns[0].group;
  for (const app of ["gateway", "agent-host", "telegram", "gateway-admin"]) {
    expect(patterns).toContain(`@agent-gateway/${app}`);
    expect(patterns).toContain(`**/${app}/**`);
  }
  expect(patterns).toContain("**/apps/**");
  expect(manifest("apps/gateway-admin").devDependencies).toEqual({
    "@agent-gateway/admin-ui": "workspace:*",
    react: "19.3.1",
    "react-dom": "19.3.1",
  });
  expect(gateway.scripts.build).toBe("vp pack");
});

test("WebSocket dependencies use exact pins and omit native accelerators", () => {
  expect(manifest(".").devDependencies["@types/ws"]).toBe("8.18.2");
  const workspace = read("pnpm-workspace.yaml");
  expect(workspace).toMatch(/minimumReleaseAge: 1440/);
  expect(workspace).toMatch(/minimumReleaseAgeStrict: true/);
  expect(workspace).not.toContain("minimumReleaseAgeExclude");
  const lock = read("pnpm-lock.yaml");
  expect(lock).not.toMatch(/^  (?:bufferutil|utf-8-validate)@/m);
  for (const app of ["gateway", "agent-host"]) {
    const fromApp = createRequire(resolve(`apps/${app}/package.json`));
    expect(fromApp("ws/package.json").version).toBe("8.23.4");
  }
});

test.each(["gateway", "agent-host"])(
  "%s pack options eliminate native resolution even when accelerators are installed",
  async (app) => {
    const root = mkdtempSync(join(tmpdir(), "websocket-pack-"));
    try {
      const modules = join(root, "node_modules");
      mkdirSync(modules);
      cpSync(`apps/${app}/node_modules/ws`, join(modules, "ws"), {
        recursive: true,
        dereference: true,
      });
      for (const name of ["bufferutil", "utf-8-validate"]) {
        const directory = join(modules, name);
        mkdirSync(directory);
        writeFileSync(
          join(directory, "package.json"),
          JSON.stringify({ name, version: "0.0.0", main: "index.cjs" }),
        );
        cpSync("devops/fixtures/forbidden-native.cjs", join(directory, "index.cjs"));
      }
      cpSync("devops/fixtures/websocket-entry.ts", join(root, "entry.ts"));
      const { default: config } = await import(`../apps/${app}/vite.config.ts`);
      const resolved = typeof config === "function" ? await config() : config;
      const nativeResolutions = [];
      await build({
        ...resolved.pack,
        config: false,
        cwd: root,
        entry: ["entry.ts"],
        outDir: join(root, "dist"),
        plugins: [
          {
            name: "observe-native-resolution",
            resolveId(source) {
              if (["bufferutil", "utf-8-validate"].includes(source)) nativeResolutions.push(source);
            },
          },
        ],
      });
      expect(nativeResolutions).toEqual([]);
      const entry = join(root, "dist", app === "gateway" ? "index.mjs" : "entry.mjs");
      const output = read(entry);
      expect(output).not.toMatch(
        /bufferutil|utf-8-validate|WS_NO_BUFFER_UTIL|WS_NO_UTF_8_VALIDATE/,
      );
      expect(output).toContain(read(`apps/${app}/node_modules/ws/LICENSE`));
      rmSync(modules, { recursive: true });
      const child = spawnSync(process.execPath, [entry], {
        cwd: root,
        env: { PATH: process.env.PATH },
        encoding: "utf8",
        timeout: 5000,
      });
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout).toBe("WebSocket bundle loaded\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  30000,
);
