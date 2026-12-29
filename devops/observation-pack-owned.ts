import assert from "node:assert/strict";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { checkArtifact, digest, noInstalledDependencies } from "./observation-artifacts.ts";
import { observationEnvironment, runObservationProcess } from "./observation-process.ts";
import type { ObservationArtifact } from "./observation-contract.ts";

export async function packObservationOwner(
  directory: string,
  log: string,
  signal?: AbortSignal,
): Promise<ObservationArtifact> {
  assert.match(process.versions.node, /^24\./, "Node 24 required");
  assert.ok(isAbsolute(directory), "Absolute fresh output directory required");
  noInstalledDependencies(join(directory, "host-tunnel-owned.mjs"));
  mkdirSync(directory, { mode: 0o700 });
  try {
    await runObservationProcess({
      command: "pnpm",
      args: [
        "--dir",
        "apps/agent-host",
        "exec",
        "vp",
        "pack",
        resolve("tests/fixtures/host-tunnel-owned.ts"),
        "--out-dir",
        directory,
      ],
      cwd: resolve("."),
      environment: observationEnvironment(),
      log,
      deadlineMs: 60000,
      signal,
    });
    assert.deepEqual(
      readdirSync(directory),
      ["host-tunnel-owned.mjs"],
      "One genuine self-contained owned test module",
    );
    const path = join(directory, "host-tunnel-owned.mjs");
    const artifact = { path, sha256: digest(path) };
    checkArtifact(artifact);
    return artifact;
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const directory = process.argv[2];
  assert.ok(
    directory && process.argv.length === 3,
    "Usage: observation-pack-owned.ts /absolute/new-directory",
  );
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    const artifact = await packObservationOwner(
      directory,
      join(dirname(directory), `${directory.split("/").at(-1)}-pack.log`),
      controller.signal,
    );
    writeFileSync(
      join(dirname(directory), `${directory.split("/").at(-1)}-artifact.json`),
      JSON.stringify(artifact, null, 2) + "\n",
      { mode: 0o600, flag: "wx" },
    );
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
  }
}
