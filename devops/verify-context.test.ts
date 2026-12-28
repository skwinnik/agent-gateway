import { afterEach, expect, test } from "vite-plus/test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function fixture(scenario: string): { root: string; env: NodeJS.ProcessEnv } {
  const root = mkdtempSync(join(tmpdir(), "delivery-verified-context-"));
  roots.push(root);
  const bin = join(root, "bin");
  expect(spawnSync("mkdir", [bin]).status).toBe(0);
  copyFileSync("devops/verify-context-fixture.sh", join(bin, "node"));
  chmodSync(join(bin, "node"), 0o755);
  return {
    root,
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      TMPDIR: root,
      FIXTURE_ROOT: root,
      FIXTURE_SCENARIO: scenario,
    },
  };
}

test("verified context is reused as the exact Buildx input", () => {
  const { root, env } = fixture("valid");
  const context = join(root, "context");
  const verified = spawnSync("bash", ["devops/verify-package-context.sh", context], {
    encoding: "utf8",
    env,
  });
  expect(verified.status, verified.stderr).toBe(0);
  expect(readFileSync(join(root, "verifier-calls"), "utf8")).toBe(
    "tests/fixtures/verify-storage-package.mjs --keep-context\n",
  );
  expect(readdirSync(context).sort()).toEqual(["Dockerfile", "index.mjs"]);
  expect(readFileSync(join(context, "index.mjs"), "utf8")).toBe("accepted entry bytes");
  const tool = join(root, "buildx");
  copyFileSync("devops/tool-fixture.sh", tool);
  chmodSync(tool, 0o755);
  const image = join(root, "image.tar");
  const built = spawnSync("bash", ["devops/build-image-verified.sh", tool, context, image], {
    encoding: "utf8",
    env,
  });
  expect(built.status, built.stderr).toBe(0);
  expect(readFileSync(join(root, "buildx-calls"), "utf8")).toContain(` ${context}\n`);
  expect(readFileSync(join(context, "index.mjs"), "utf8")).toBe("accepted entry bytes");
  expect(readFileSync(image, "utf8")).toBe("synthetic OCI archive");
});

test.each(["failed", "spoofed", "forged", "extra-file", "linked"])(
  "verification %s cannot promote a context",
  (scenario) => {
    const { root, env } = fixture(scenario);
    const context = join(root, "context");
    const result = spawnSync("bash", ["devops/verify-package-context.sh", context], {
      encoding: "utf8",
      env,
    });
    expect(result.status).not.toBe(0);
    expect(existsSync(context)).toBe(false);
    expect(readFileSync(join(root, "verifier-calls"), "utf8")).toBe(
      "tests/fixtures/verify-storage-package.mjs --keep-context\n",
    );
  },
);

test("existing destination cannot be replaced", () => {
  const { root, env } = fixture("valid");
  const context = join(root, "context");
  symlinkSync(resolve("devops"), context, "dir");
  const result = spawnSync("bash", ["devops/verify-package-context.sh", context], {
    encoding: "utf8",
    env,
  });
  expect(result.status).not.toBe(0);
  expect(existsSync(join(root, "verifier-calls"))).toBe(false);
});
