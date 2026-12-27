import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { openStore, inspectStore } from "../../packages/process-storage/src/index.mjs";

const [root, scenario] = process.argv.slice(2);
const mode = scenario.replace("interrupted-", "");
const stateDir = join(root, "sync-state");
const file = join(stateDir, "state.sqlite");
if (mode === "replacement") {
  openStore({ role: "gateway", stateDir, create: true }).close();
  fs.rmSync(file);
}
if (scenario.startsWith("interrupted-")) {
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const [source, stateDir, target] = process.argv.slice(1);
    const open = fs.openSync, sync = fs.fsyncSync;
    const paths = new Map();
    fs.openSync = (path, ...args) => { const fd = open(path, ...args); paths.set(fd, path); return fd; };
    fs.fsyncSync = (fd) => { if (paths.get(fd) === target) process.kill(process.pid, 'SIGKILL'); return sync(fd); };
    syncBuiltinESMExports();
    const { openStore } = await import(source);
    openStore({role:'gateway',stateDir,create:true});
  `,
      new URL("../../packages/process-storage/src/index.mjs", import.meta.url).href,
      stateDir,
      mode === "state" ? stateDir : root,
    ],
    { env: {}, encoding: "utf8" },
  );
  assert.equal(child.signal, "SIGKILL");
}
const original = {
  openSync: fs.openSync,
  closeSync: fs.closeSync,
  fsyncSync: fs.fsyncSync,
  mkdirSync: fs.mkdirSync,
};
const paths = new Map();
const events = [];
let fail = true;
if (!scenario.startsWith("interrupted-") && (mode === "empty" || mode === "state"))
  fs.mkdirSync(stateDir, { mode: 0o700 });
fs.openSync = (path, ...args) => {
  const fd = original.openSync(path, ...args);
  paths.set(fd, path);
  if (path === file && args[0] & fs.constants.O_EXCL) events.push("create");
  return fd;
};
fs.closeSync = (fd) => {
  paths.delete(fd);
  return original.closeSync(fd);
};
fs.fsyncSync = (fd) => {
  const path = paths.get(fd);
  if (path === root || path === stateDir) {
    events.push(path === root ? "parent" : "state");
    if (fail && path === (mode === "state" ? stateDir : root))
      throw new Error("synthetic sync failure");
  }
  return original.fsyncSync(fd);
};
if (mode === "concurrent")
  fs.mkdirSync = (path, ...args) => {
    const result = original.mkdirSync(path, ...args);
    // Pause the directory creator while a second initializer sees its empty dir.
    const contender = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      const [source, stateDir, parent] = process.argv.slice(1);
      const open = fs.openSync, sync = fs.fsyncSync;
      const paths = new Map();
      fs.openSync = (path, ...args) => { const fd = open(path, ...args); paths.set(fd, path); return fd; };
      fs.fsyncSync = (fd) => { if (paths.get(fd) === parent) throw new Error('contender parent sync'); return sync(fd); };
      syncBuiltinESMExports();
      const { openStore } = await import(source);
      assert.throws(() => openStore({role:'gateway',stateDir,create:true}), /contender parent sync/);
      assert.equal(fs.existsSync(stateDir + '/state.sqlite'), false);
    `,
        new URL("../../packages/process-storage/src/index.mjs", import.meta.url).href,
        stateDir,
        root,
      ],
      { env: {}, encoding: "utf8" },
    );
    assert.equal(contender.status, 0, contender.stderr);
    return result;
  };
if (mode === "race")
  fs.mkdirSync = (path, ...args) => {
    original.mkdirSync(path, ...args);
    throw Object.assign(new Error("synthetic mkdir race"), { code: "EEXIST" });
  };
syncBuiltinESMExports();
try {
  assert.throws(
    () => openStore({ role: "gateway", stateDir, create: true }),
    /synthetic sync failure/,
  );
  if (mode !== "state") assert.equal(fs.existsSync(file), false);
  const committed = mode === "state" ? inspectStore({ role: "gateway", stateDir }) : null;
  fs.writeFileSync(join(stateDir, "preserve.txt"), "synthetic preserved bytes", { mode: 0o600 });
  events.length = 0;
  // Repeated failure must not turn an incomplete durability barrier into success.
  assert.throws(
    () => openStore({ role: "gateway", stateDir, create: true }),
    /synthetic sync failure/,
  );
  fail = false;
  events.length = 0;
  const store = openStore({ role: "gateway", stateDir, create: true });
  const metadata = store.metadata;
  store.close();
  assert.ok(events.includes("state"));
  if (mode !== "state") assert.deepEqual(events, ["parent", "create", "state"]);
  assert.equal(
    fs.readFileSync(join(stateDir, "preserve.txt"), "utf8"),
    "synthetic preserved bytes",
  );
  events.length = 0;
  openStore({ role: "gateway", stateDir, create: true }).close();
  assert.deepEqual(events, ["state"]);
  assert.equal(metadata.generation, committed ? committed.generation + 2 : 1);
  if (committed) assert.equal(metadata.identity, committed.identity);
} finally {
  Object.assign(fs, original);
  syncBuiltinESMExports();
}
console.log("sync verified");
