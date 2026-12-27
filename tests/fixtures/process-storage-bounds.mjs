import assert from "node:assert/strict";
import fs from "node:fs";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openStore, inspectStore } from "../../packages/process-storage/src/index.mjs";

const [root, mode] = process.argv.slice(2);
const stateDir = join(root, "bounded-state");
const file = join(stateDir, "state.sqlite");
const original = { ...fs };
const spawn = cp.spawnSync;
if (mode.startsWith("capacity-")) {
  const options = { role: "gateway", stateDir };
  const existing = mode === "capacity-late-existing";
  if (existing) openStore({ ...options, create: true }).close();
  const baseline = existing ? inspectStore(options) : null;
  const inode = existing ? fs.statSync(file).ino : null;
  const block = 4096n;
  const headroom = 64n * 1024n * 1024n;
  const required = () =>
    headroom +
    4n *
      [file, file + "-wal"].reduce((sum, path) => {
        const size = original.existsSync(path)
          ? original.statSync(path, { bigint: true }).size
          : 0n;
        return sum + ((size + block - 1n) / block) * block;
      }, 0n);
  const budget =
    mode === "capacity-create-low"
      ? headroom / 2n
      : mode === "capacity-sufficient"
        ? 256n * 1024n * 1024n
        : required();
  const exec = DatabaseSync.prototype.exec;
  const close = DatabaseSync.prototype.close;
  let committed;
  let writer;
  let closes = 0;
  let flushed = false;
  const checks = [];
  DatabaseSync.prototype.exec = function (sql) {
    const result = exec.call(this, sql);
    if (sql === "COMMIT") {
      committed = { ...this.prepare("SELECT identity, generation FROM storage_metadata").get() };
      writer = this;
    }
    return result;
  };
  DatabaseSync.prototype.close = function () {
    if (this === writer) closes++;
    return close.call(this);
  };
  fs.fsyncSync = (fd) => {
    original.fsyncSync(fd);
    if (committed && original.fstatSync(fd).isDirectory()) flushed = true;
  };
  fs.statfsSync = (path, opts) => {
    assert.equal(path, stateDir);
    assert.equal(opts.bigint, true);
    checks.push({ required: required(), committed: !!committed, flushed });
    return { bsize: block, bavail: budget / block, bfree: 2n ** 60n };
  };
  syncBuiltinESMExports();
  let escaped;
  let caught;
  try {
    escaped = openStore({ ...options, create: true });
  } catch (error) {
    caught = error;
  }
  if (mode === "capacity-sufficient") {
    assert.equal(caught, undefined);
    const metadata = escaped.metadata;
    escaped.close();
    assert.equal(inspectStore(options).identity, metadata.identity);
    const reopened = openStore(options);
    assert.equal(reopened.metadata.identity, metadata.identity);
    assert.equal(reopened.metadata.generation, metadata.generation + 1);
    reopened.close();
  } else {
    assert.equal(escaped, undefined, "no writable handle may escape");
    assert.match(caught?.message ?? "", /Insufficient storage inspection capacity/);
    if (mode === "capacity-create-low") {
      assert.equal(original.existsSync(file), false, "reject before exclusive database creation");
      assert.deepEqual(original.readdirSync(stateDir), []);
      assert.equal(committed, undefined);
    } else {
      assert.ok(checks[0].required <= budget, "preliminary capacity admits open");
      assert.ok(checks.at(-1).required > budget, "actual DB and WAL exceed budget");
      assert.equal(checks.at(-1).committed, true);
      assert.equal(checks.at(-1).flushed, true);
      assert.equal(committed.generation, existing ? baseline.generation + 1 : 1);
      if (existing) {
        assert.equal(committed.identity, baseline.identity);
        assert.equal(original.statSync(file).ino, inode);
      }
      assert.equal(closes, 1, "failed writer closes exactly once");
      assert.throws(() => writer.prepare("SELECT 1"), /closed|not open/i);
    }
  }
  fs.statfsSync = original.statfsSync;
  fs.fsyncSync = original.fsyncSync;
  DatabaseSync.prototype.exec = exec;
  DatabaseSync.prototype.close = close;
  syncBuiltinESMExports();
  if (mode.startsWith("capacity-late-")) {
    const recovered = inspectStore(options);
    assert.equal(recovered.identity, committed.identity);
    assert.equal(recovered.generation, committed.generation);
    const reopened = openStore(options);
    assert.equal(reopened.metadata.identity, committed.identity);
    assert.equal(reopened.metadata.generation, committed.generation + 1);
    reopened.close();
  }
} else if (mode.startsWith("sync-") || mode.startsWith("close-")) {
  const target = mode.endsWith("parent") ? root : mode.endsWith("state") ? stateDir : file;
  const primary = Object.assign(new Error("synthetic sync EIO"), { code: "EIO" });
  const secondary = Object.assign(new Error("synthetic close EINTR"), { code: "EINTR" });
  const paths = new Map();
  let closes = 0;
  let syncs = 0;
  fs.openSync = (path, ...args) => {
    const fd = original.openSync(path, ...args);
    paths.set(fd, path);
    return fd;
  };
  fs.fsyncSync = (fd) => {
    if (paths.get(fd) === target) {
      syncs++;
      if (mode.startsWith("sync-")) throw primary;
    }
    return original.fsyncSync(fd);
  };
  fs.closeSync = (fd) => {
    const path = paths.get(fd);
    paths.delete(fd);
    original.closeSync(fd);
    if (path === target) {
      closes++;
      throw secondary;
    }
  };
  syncBuiltinESMExports();
  let caught;
  try {
    openStore({ role: "gateway", stateDir, create: true });
  } catch (error) {
    caught = error;
  }
  assert.equal(syncs, 1);
  assert.equal(closes, 1);
  assert.equal(caught, mode.startsWith("sync-") ? primary : secondary);
} else {
  openStore({ role: "gateway", stateDir, create: true }).close();
  if (mode === "sparse") {
    const fd = fs.openSync(file + "-wal", "wx", 0o600);
    fs.ftruncateSync(fd, 16 * 1024 * 1024);
    fs.closeSync(fd);
    assert.equal(fs.statSync(file + "-wal").blocks, 0);
  }
  const snapshot = () =>
    fs
      .readdirSync(stateDir)
      .sort()
      .map((name) => {
        const path = join(stateDir, name);
        const s = fs.statSync(path, { bigint: true });
        return {
          name,
          bytes: fs.readFileSync(path),
          size: s.size,
          blocks: s.blocks,
          ino: s.ino,
          mode: s.mode,
          mtime: s.mtimeNs,
          ctime: s.ctimeNs,
        };
      });
  const before = snapshot();
  let copies = 0;
  let capacities = 0;
  let scratches = 0;
  fs.mkdtempSync = (...args) => {
    scratches++;
    return original.mkdtempSync(...args);
  };
  let result;
  let options;
  if (mode === "capacity")
    fs.statfsSync = (path, opts) => {
      assert.equal(path, stateDir);
      assert.equal(opts.bigint, true);
      capacities++;
      return { ...original.statfsSync(path, opts), bavail: 1n, bfree: 2n ** 60n };
    };
  cp.spawnSync = (command, args, opts) => {
    copies++;
    if (mode !== "stall") return spawn(command, args, opts);
    options = opts;
    // Real stuck child, with an independent fallback so RED cannot hang.
    // It ignores SIGTERM; only SIGKILL meets the inspection deadline.
    const code = `import fs from 'node:fs';
      process.on('SIGTERM', () => {});
      fs.writeFileSync(process.argv[2] + '/partial-copy', 'synthetic partial copy', { mode: 0o600 });
      fs.writeFileSync(process.argv[1], String(process.pid));
      setTimeout(() => process.exit(90), 10000);
      setInterval(() => {}, 100);`;
    result = spawn(command, ["--input-type=module", "-e", code, join(root, "copy-pid"), args[4]], {
      ...opts,
      timeout: opts.timeout || 8000,
      killSignal: opts.killSignal || "SIGKILL",
    });
    return result;
  };
  syncBuiltinESMExports();
  const start = performance.now();
  let caught;
  try {
    inspectStore({ role: "gateway", stateDir });
  } catch (error) {
    caught = error;
  }
  const elapsed = performance.now() - start;
  assert.deepEqual(snapshot(), before, "original files and scratch cleanup");
  if (mode === "stall") {
    const pid = Number(fs.readFileSync(join(root, "copy-pid"), "utf8"));
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "child reaped");
    assert.equal(result.signal, "SIGKILL");
    assert.equal(result.error.code, "ETIMEDOUT");
    assert.ok(elapsed < 6500, `copy took ${elapsed}ms`);
    assert.ok(options.timeout > 0);
    assert.equal(options.killSignal, "SIGKILL");
    assert.equal(copies, 1);
    assert.equal(scratches, 1);
  } else {
    assert.equal(scratches, 0, "reject before creating scratch directory");
    assert.equal(copies, 0, "reject before allocating a copy");
    if (mode === "capacity") assert.equal(capacities, 1);
  }
  assert.ok(caught, "inspection must reject");
}
