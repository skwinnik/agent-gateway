import { test, expect } from "vite-plus/test";
import { readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fixture } from "./source-fixture.mjs";
import { gatewayServingTests } from "./fixtures/gateway-serving.mjs";
import "./diagnostics.test.mjs";
import "./storage-cli.test.mjs";

const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
test.each(["gateway", "agent-host", "telegram"])(
  "%s has exactly one self-contained bundle",
  (app) => {
    expect(readdirSync(`apps/${app}/dist`)).toEqual(["index.mjs"]);
    const text = readFileSync(`apps/${app}/dist/index.mjs`, "utf8");
    expect(text).not.toMatch(/(?:from|import\s*\()\s*["'](?:@agent-gateway|\.\.\/|\.\/)/);
    expect(text).not.toMatch(/from\s*["']node:sqlite/);
    expect(text).toContain("node:sqlite");
    const f = fixture(app);
    try {
      expect(existsSync(join(f.dir, "node_modules"))).toBe(false);
    } finally {
      rmSync(f.dir, { recursive: true, force: true });
    }
  },
);
gatewayServingTests(revision);
