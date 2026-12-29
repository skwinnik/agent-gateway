import { describe, test, expect } from "vite-plus/test";
import { readFileSync, readdirSync, rmSync, existsSync, lstatSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fixture } from "./source-fixture.mjs";
import { tunnelAcceptance } from "./fixtures/tunnel-acceptance.mjs";
import { gatewayServingTests } from "./fixtures/gateway-serving.mjs";
import { resources } from "./fixtures/administrative-http.mjs";
import { successfulResource, withAdministration } from "./fixtures/administrative-scenarios.mjs";
import "./diagnostics.test.mjs";
import "./storage-cli.test.mjs";

const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
test.each(["gateway", "agent-host", "telegram"])(
  "%s has exactly one self-contained bundle",
  (app) => {
    const directory = `apps/${app}/dist`;
    const entry = join(directory, "index.mjs");
    expect(
      readdirSync(directory).join(",") === "index.mjs" && lstatSync(entry).isFile(),
      "exactly one regular bundle entry, without asset, map or license sidecars",
    ).toBe(true);
    const text = readFileSync(entry, "utf8");
    expect(
      /\b(?:from\s*|import\s*(?:\(\s*)?|(?:__)?require\s*\(\s*)["'`](?:@agent-gateway\/|(?:jose|ws|bufferutil|utf-8-validate)(?:[/'"`])|\.\.?\/)/.test(
        text,
      ),
      "no unresolved static, side-effect, dynamic or require package imports",
    ).toBe(false);
    expect(
      /\b(?:from\s*|import\s*)["']node:sqlite["']/.test(text),
      "SQLite is not eagerly imported",
    ).toBe(false);
    expect(
      /process\.getBuiltinModule\(\s*["']node:sqlite["']\s*\)/.test(text),
      "SQLite retains lazy builtin resolution",
    ).toBe(true);
    expect(/sourceMappingURL\s*=/.test(text), "no inline or external source map").toBe(false);
    expect(
      [resolve("."), realpathSync(".")].some((root) => text.includes(root)),
      "no absolute checkout paths",
    ).toBe(false);
    if (["gateway", "agent-host"].includes(app)) {
      expect(text).toContain(readFileSync(`apps/${app}/node_modules/ws/LICENSE`, "utf8"));
      expect(text).not.toMatch(/bufferutil|utf-8-validate|WS_NO_BUFFER_UTIL|WS_NO_UTF_8_VALIDATE/);
    }
    if (app === "gateway") {
      const notice = readFileSync("apps/gateway/node_modules/jose/LICENSE.md", "utf8");
      expect(
        notice.length > 0 && text.includes(notice),
        "complete installed jose MIT notice intact",
      ).toBe(true);
    }
    const f = fixture(app);
    try {
      expect(existsSync(join(f.dir, "node_modules"))).toBe(false);
    } finally {
      rmSync(f.dir, { recursive: true, force: true });
    }
  },
);
test.each([false, true])(
  "isolated gateway bundle serves signed resources and rejects invalid signatures configured=%s",
  async (configured) => {
    await withAdministration(
      async (g) => {
        const assertion = g.key.assertion();
        const invalid = g.other.assertion({}, { kid: g.key.jwk.kid });
        for (const target of resources) {
          successfulResource(await g.request(assertion, { target }).done, g, target);
          const denied = await g.request(invalid, { target }).done;
          expect(denied.status === 403, "invalid signature rejected").toBe(true);
          expect(denied.body.length === 0, "denial contains no resource data").toBe(true);
          expect(denied.headers["cache-control"] === "no-store", "uncacheable denial").toBe(true);
        }
        expect(g.service.calls() === 1, "real verifier uses the loopback signing key").toBe(true);
        if (!configured) {
          g.child.child.kill("SIGTERM");
          const result = await g.child.done;
          expect(result.code === 0, "diskless bundle exits cleanly").toBe(true);
          expect(result.stderr.includes("SQLite"), "diskless resources do not load SQLite").toBe(
            false,
          );
        }
      },
      { revision, configured },
    );
  },
);
gatewayServingTests(revision);

tunnelAcceptance({ revision });

// Built Host cases live only in this dedicated artifact suite.
import { registerParentHostAcceptance } from "./fixtures/observation-registration.ts";
import { registerHostPeerAcceptance } from "./fixtures/host-tunnel-peer-scenarios.ts";
describe("built Host real gateway", () =>
  registerParentHostAcceptance({
    entry: resolve("apps/gateway/dist/index.mjs"),
    revision,
    hostBundle: resolve("apps/agent-host/dist/index.mjs"),
  }));
describe("built Host independent peer", () =>
  registerHostPeerAcceptance(resolve("apps/agent-host/dist/index.mjs")));
