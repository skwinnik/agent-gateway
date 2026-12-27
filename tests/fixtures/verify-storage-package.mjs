import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { launch, ready, stop } from "../source-fixture.mjs";

const root = mkdtempSync(join(tmpdir(), "accepted-storage-package-"));
const context = join(root, "context");
const stateDir = join(root, "state");
const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
let child;
try {
  const packed = spawnSync("bash", ["scripts/package.sh", context], {
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(packed.status, 0, packed.stderr);
  assert.deepEqual(readdirSync(context).sort(), ["Dockerfile", "index.mjs"]);
  assert.ok(readFileSync(join(context, "Dockerfile"), "utf8").includes(revision));
  const entry = join(context, "index.mjs");
  const run = async (args) => {
    const process = launch(entry, args);
    try {
      return await process.done;
    } finally {
      await stop(process);
    }
  };
  for (const configured of [false, true]) {
    if (configured) assert.equal((await run(["storage", "init", "--state-dir", stateDir])).code, 0);
    child = launch(entry, configured ? ["--state-dir", stateDir] : []);
    await ready(child);
    for (const [path, status, body] of [
      ["/healthz", 200, "ok"],
      ["/revision", 200, revision],
      ["/missing", 404, ""],
    ]) {
      const response = await fetch("http://127.0.0.1:8080" + path);
      assert.equal(response.status, status);
      assert.equal(await response.text(), body);
    }
    child.child.kill("SIGTERM");
    assert.equal((await child.done).code, 0);
    if (configured) {
      assert.equal((await run(["storage", "status", "--state-dir", stateDir])).code, 0);
      assert.equal((await run(["storage", "init", "--state-dir", stateDir])).code, 0);
      assert.equal((await run(["storage", "status", "--state-dir", stateDir])).code, 0);
    }
  }
  assert.deepEqual(readdirSync(context).sort(), ["Dockerfile", "index.mjs"]);
  console.log(
    "Actual pack accepted: exactly two context files, stamped revision, exact probes, isolated init/status and configured reopen",
  );
} finally {
  if (child) await stop(child);
  rmSync(root, { recursive: true, force: true });
}
