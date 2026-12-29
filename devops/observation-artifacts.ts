import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire, isBuiltin } from "node:module";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import type { ObservationArtifact, ObservationInput } from "./observation-contract.ts";

export function digest(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
export function regularFile(path: string): void {
  assert.ok(isAbsolute(path) && realpathSync(path) === path, "Real absolute path required");
  const stat = lstatSync(path);
  assert.ok(stat.isFile() && stat.nlink === 1, "Regular unlinked file required");
}
export function noInstalledDependencies(path: string): void {
  for (let directory = dirname(path); ; directory = dirname(directory)) {
    assert.ok(
      !existsSync(join(directory, "node_modules")),
      "Artifact must be isolated from installed dependencies",
    );
    if (dirname(directory) === directory) break;
  }
}
export function checkArtifact(artifact: ObservationArtifact): void {
  regularFile(artifact.path);
  assert.equal(digest(artifact.path), artifact.sha256, "Exact artifact SHA-256");
  assert.ok(artifact.path.endsWith(".mjs"), "Executable bundle must be ESM JavaScript");
  const contents = readFileSync(artifact.path, "utf8");
  for (const root of [resolve("."), realpathSync(".")])
    assert.ok(!contents.includes(root), "No absolute checkout path");
  assert.ok(!/sourceMappingURL\s*=/.test(contents), "No source map fallback");
  // Bundlers preserve license/JSDoc examples containing import statements.
  const executable = contents.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const match of executable.matchAll(
    /\b(?:from\s*|import\s*(?:\(\s*)?|(?:__)?require\s*\(\s*)["'`]([^"'`]+)["'`]/g,
  )) {
    assert.ok(isBuiltin(match[1]), `Unbundled dependency: ${match[1]}`);
  }
}
export function checkAcceptedContext(entry: ObservationArtifact, revision: string): void {
  checkArtifact(entry);
  assert.equal(join(dirname(entry.path), "index.mjs"), entry.path);
  assert.deepEqual(readdirSync(dirname(entry.path)).sort(), ["Dockerfile", "index.mjs"]);
  const dockerfile = join(dirname(entry.path), "Dockerfile");
  regularFile(dockerfile);
  assert.equal(
    readFileSync(dockerfile, "utf8"),
    readFileSync("apps/gateway/Dockerfile", "utf8").replaceAll("__REVISION__", revision),
    "Exact accepted Dockerfile and baked revision",
  );
  noInstalledDependencies(entry.path);
}
export type ArtifactWorkspace = Readonly<{
  directory: string;
  gateway: ObservationArtifact;
  host: ObservationArtifact;
  owned: ObservationArtifact;
  verify(): void;
  close(): void;
}>;
export function artifactWorkspace(
  input: Exclude<ObservationInput, { mode: "source" }>,
): ArtifactWorkspace {
  for (const artifact of [input.gateway, input.host, input.owned]) checkArtifact(artifact);
  const directory = mkdtempSync(join(tmpdir(), "observation-artifacts-"));
  try {
    const copy = (artifact: ObservationArtifact, name: string): ObservationArtifact => {
      const path = join(directory, name);
      copyFileSync(artifact.path, path);
      const result = { path, sha256: artifact.sha256 };
      checkArtifact(result);
      noInstalledDependencies(path);
      return result;
    };
    const gateway = input.mode === "accepted" ? input.gateway : copy(input.gateway, "gateway.mjs");
    const host = copy(input.host, "host.mjs");
    const owned = copy(input.owned, "owned.mjs");
    return {
      directory,
      gateway,
      host,
      owned,
      verify() {
        for (const artifact of [input.gateway, input.host, input.owned, gateway, host, owned])
          checkArtifact(artifact);
        for (const artifact of [gateway, host, owned]) noInstalledDependencies(artifact.path);
      },
      close() {
        rmSync(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
export function verifySourceLinks(): void {
  assert.match(process.versions.node, /^24\./, "Node 24 required");
  for (const app of ["gateway", "agent-host"]) {
    const from = createRequire(resolve(`apps/${app}/package.json`));
    for (const name of [
      "gateway-probes",
      "process-storage",
      ...(app === "gateway" ? ["admin-ui"] : []),
    ]) {
      const link = resolve(`apps/${app}/node_modules/@agent-gateway/${name}`);
      assert.ok(lstatSync(link).isSymbolicLink(), "Actual workspace package link required");
      assert.equal(realpathSync(link), realpathSync(resolve(`packages/${name}`)));
      const specifier =
        name === "admin-ui" ? "@agent-gateway/admin-ui/build" : `@agent-gateway/${name}`;
      const target = from.resolve(specifier);
      assert.ok(
        target.endsWith(".ts") && !target.includes("/dist/"),
        "Node consumes erasable workspace source",
      );
    }
  }
}
