import { afterEach, expect, test } from "vite-plus/test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { artifactWorkspace, checkArtifact, checkAcceptedContext } from "./observation-artifacts.ts";
import type { ObservationArtifact } from "./observation-contract.ts";
const roots: string[] = [];
function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), "observation-control-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function fixture(
  root: string,
  name: string,
  contents = "export const value = 1;\n",
): ObservationArtifact {
  const path = join(root, name);
  writeFileSync(path, contents);
  return { path, sha256: createHash("sha256").update(contents).digest("hex") };
}
test("isolates copied artifacts and preserves accepted entry in place without owning it", () => {
  const root = scratch();
  const gateway = fixture(root, "gateway.mjs");
  const host = fixture(root, "host.mjs");
  const owned = fixture(root, "owned.mjs");
  for (const mode of ["bundles", "accepted"] as const) {
    const workspace = artifactWorkspace({
      mode,
      gateway,
      host,
      owned,
      revision: "a".repeat(40),
      reportDirectory: root,
    });
    const copied = workspace.directory;
    try {
      expect(workspace.gateway.path === gateway.path).toBe(mode === "accepted");
      expect(workspace.host.path).not.toBe(host.path);
      expect(workspace.owned.path).not.toBe(owned.path);
      expect(readdirSync(copied).sort()).toEqual(
        mode === "accepted" ? ["host.mjs", "owned.mjs"] : ["gateway.mjs", "host.mjs", "owned.mjs"],
      );
      workspace.verify();
      writeFileSync(workspace.owned.path, "changed");
      expect(() => workspace.verify()).toThrow();
    } finally {
      workspace.close();
    }
    expect(existsSync(copied)).toBe(false);
    expect(readFileSync(gateway.path, "utf8")).toContain("value = 1");
  }
});
test("refuses wrong digests, symlinks, source imports, bare dependencies and checkout paths", () => {
  const root = scratch();
  const valid = fixture(root, "valid.mjs");
  expect(() => checkArtifact({ ...valid, sha256: "f".repeat(64) })).toThrow();
  const link = join(root, "link.mjs");
  symlinkSync(valid.path, link);
  expect(() => checkArtifact({ ...valid, path: link })).toThrow();
  for (const [index, code] of [
    "import './source.ts';",
    "import ws from 'ws';",
    "const x = require('dependency');",
    `const root = ${JSON.stringify(process.cwd())};`,
  ].entries())
    expect(() => checkArtifact(fixture(root, `bad-${index}.mjs`, code))).toThrow();
  expect(() =>
    checkArtifact(fixture(root, "builtin.mjs", "import fs from 'node:fs';")),
  ).not.toThrow();
});
test("accepted context requires unchanged exact Dockerfile and no extra files or installed dependencies", () => {
  const root = scratch();
  const context = join(root, "context");
  mkdirSync(context);
  const entry = fixture(context, "index.mjs");
  const revision = "a".repeat(40);
  writeFileSync(
    join(context, "Dockerfile"),
    readFileSync("apps/gateway/Dockerfile", "utf8").replaceAll("__REVISION__", revision),
  );
  expect(() => checkAcceptedContext(entry, revision)).not.toThrow();
  expect(() => checkAcceptedContext(entry, "b".repeat(40))).toThrow();
  mkdirSync(join(root, "node_modules"));
  expect(() => checkAcceptedContext(entry, revision)).toThrow();
  rmSync(join(root, "node_modules"), { recursive: true });
  writeFileSync(join(context, "extra"), "not allowed");
  expect(() => checkAcceptedContext(entry, revision)).toThrow();
});
