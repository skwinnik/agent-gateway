import { expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { packObservationOwner } from "./observation-pack-owned.ts";
import { launchHostFixture } from "../tests/fixtures/host-tunnel-process.ts";

test("packs the real owned-job module and loads its production imports in dependency-free isolation", async () => {
  const root = mkdtempSync(join(tmpdir(), "observation-owned-control-"));
  try {
    const directory = join(root, "bundle");
    const artifact = await packObservationOwner(directory, join(root, "pack.log"));
    expect(readdirSync(directory)).toEqual(["host-tunnel-owned.mjs"]);
    expect(artifact.sha256).toMatch(/^[a-f0-9]{64}$/);
    // Missing args stop before network use, after resolving real bundled imports.
    const child = launchHostFixture(artifact.path, []);
    try {
      expect((await child.done).code).toBe(1);
      expect(child.output()).toContain("Missing fixture state");
      expect(child.output()).not.toContain("ERR_MODULE_NOT_FOUND");
    } finally {
      await child.stop();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 65000);
