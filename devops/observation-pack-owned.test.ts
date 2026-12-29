import { expect, test } from "vite-plus/test";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { packObservationOwner } from "./observation-pack-owned.ts";
import { launchHostFixture } from "../tests/fixtures/host-tunnel-process.ts";
import { openStore } from "../packages/process-storage/src/index.ts";
import { inventory } from "../packages/process-storage/src/location.ts";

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
    // Bundled storage re-executes this entry, without normal fixture arguments.
    const stateDir = join(root, "state");
    openStore({ role: "agent-host", stateDir, create: true }).close();
    const file = join(stateDir, "state.sqlite");
    const scratch = mkdtempSync(join(stateDir, ".storage-inspect-"));
    const copied = spawnSync(process.execPath, [artifact.path], {
      cwd: root,
      env: { AGENT_GATEWAY_COPY_CHILD: "1" },
      input: JSON.stringify(
        { stateDir, scratch, files: inventory(file).slice(0, 2) },
        (_, value: unknown) => (typeof value === "bigint" ? String(value) : value),
      ),
      encoding: "utf8",
      maxBuffer: 4096,
      timeout: 5000,
      killSignal: "SIGKILL",
    });
    expect(copied.status).toBe(0);
    expect(copied.signal).toBeNull();
    expect(copied.stdout).toBe("");
    expect(readFileSync(join(scratch, "state.sqlite"))).toEqual(readFileSync(file));
    const lookup = launchHostFixture(artifact.path, [], { AGENT_GATEWAY_LOOKUP_CHILD: "1" });
    try {
      lookup.child.send({ hostname: "127.0.0.1", options: { family: 4 } });
      expect(await lookup.done).toEqual({ code: 0, signal: null });
      expect(lookup.messages).toEqual([{ ok: true, address: "127.0.0.1", family: 4 }]);
      expect(lookup.output()).toBe("");
    } finally {
      await lookup.stop();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 65000);
