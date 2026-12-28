import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { openStore, inspectStore } from "../../packages/process-storage/src/index.ts";

const [mode, first, second] = process.argv.slice(2);
if (!mode || !first) throw new Error("Missing storage child arguments");

if (mode === "oversized-sparse") {
  if (!second) throw new Error("Missing storage file");
  const original = fs.mkdtempSync;
  let copies = 0;
  fs.writeFileSync(second, "synthetic foreign database", { mode: 0o600 });
  fs.mkdtempSync = () => {
    copies++;
    throw new Error("inspection copy attempted");
  };
  syncBuiltinESMExports();
  try {
    for (const size of [8 * 1024 * 1024 + 1, 2 ** 40]) {
      fs.truncateSync(second, size);
      const before = fs.lstatSync(second, { bigint: true });
      const directory = fs.lstatSync(first, { bigint: true });
      assert.throws(() => inspectStore({ role: "gateway", stateDir: first }), /size limit/);
      assert.throws(
        () => openStore({ role: "gateway", stateDir: first, create: true }),
        /size limit/,
      );
      assert.equal(copies, 0);
      assert.deepEqual(fs.lstatSync(second, { bigint: true }), before);
      assert.deepEqual(fs.lstatSync(first, { bigint: true }), directory);
      assert.deepEqual(fs.readdirSync(first), ["state.sqlite"]);
    }
  } finally {
    fs.mkdtempSync = original;
    syncBuiltinESMExports();
  }
} else if (mode === "oversized-wal") {
  const db = new DatabaseSync(first);
  db.exec(
    "PRAGMA wal_autocheckpoint=0; BEGIN; CREATE TABLE padding(value BLOB); INSERT INTO padding VALUES(zeroblob(8388608)); DROP TABLE padding; COMMIT",
  );
  const pages = db.prepare("PRAGMA page_count").get()?.page_count;
  const pageSize = db.prepare("PRAGMA page_size").get()?.page_size;
  if (typeof pages !== "number" || typeof pageSize !== "number")
    throw new Error("Invalid SQLite size");
  fs.writeSync(1, String(pages * pageSize));
  process.kill(process.pid, "SIGKILL");
} else if (mode === "foreign-rollback" || mode === "foreign-wal") {
  const db = new DatabaseSync(first);
  db.exec(
    `${mode === "foreign-wal" ? "PRAGMA journal_mode=WAL;" : ""}CREATE TABLE foreign_table(x);INSERT INTO foreign_table VALUES(9)`,
  );
  const journal = db.prepare("PRAGMA journal_mode").get()?.journal_mode;
  process.stdout.write(String(journal));
  if (mode === "foreign-wal") process.kill(process.pid, "SIGKILL");
  else db.close();
} else if (mode === "incompatible-wal") {
  const db = new DatabaseSync(first);
  db.exec("PRAGMA wal_autocheckpoint=0; CREATE TABLE incompatible(value TEXT) STRICT");
  fs.writeSync(1, String(db.prepare("PRAGMA journal_mode").get()?.journal_mode));
  process.kill(process.pid, "SIGKILL");
} else if (mode === "lock-contender") {
  try {
    const db = new DatabaseSync(first);
    db.exec("BEGIN IMMEDIATE");
    db.close();
    process.exitCode = 2;
  } catch {
    process.exitCode = 0;
  }
} else if (mode === "sqlite-busy-contender") {
  const db = new DatabaseSync(first, { timeout: 0 });
  try {
    db.exec("BEGIN IMMEDIATE");
    process.exitCode = 2;
  } catch (error) {
    if (!(
      error instanceof Error &&
      "errcode" in error &&
      typeof error.errcode === "number" &&
      (error.errcode & 255) === 5
    ))
      throw error;
  } finally {
    db.close();
  }
} else if (mode === "simultaneous-init") {
  try {
    const store = openStore({ role: "gateway", stateDir: first, create: true });
    console.log(JSON.stringify(store.metadata));
    store.close();
  } catch {
    process.exitCode = 1;
  }
} else if (mode === "valid-crash-wal") {
  const store = openStore({ role: "gateway", stateDir: first, create: true });
  store.transaction((tx) => tx.advanceGeneration());
  process.kill(process.pid, "SIGKILL");
} else if (mode === "interrupted-sync") {
  if (!second) throw new Error("Missing target directory");
  const originalOpen = fs.openSync;
  const originalSync = fs.fsyncSync;
  const paths = new Map<number, fs.PathLike>();
  fs.openSync = (path, ...args) => {
    const fd = originalOpen(path, ...args);
    paths.set(fd, path);
    return fd;
  };
  fs.fsyncSync = (fd) => {
    if (paths.get(fd) === second) process.kill(process.pid, "SIGKILL");
    originalSync(fd);
  };
  syncBuiltinESMExports();
  openStore({ role: "gateway", stateDir: first, create: true });
} else if (mode === "concurrent-contender") {
  if (!second) throw new Error("Missing parent directory");
  const originalOpen = fs.openSync;
  const originalSync = fs.fsyncSync;
  const paths = new Map<number, fs.PathLike>();
  fs.openSync = (path, ...args) => {
    const fd = originalOpen(path, ...args);
    paths.set(fd, path);
    return fd;
  };
  fs.fsyncSync = (fd) => {
    if (paths.get(fd) === second) throw new Error("contender parent sync");
    originalSync(fd);
  };
  syncBuiltinESMExports();
  assert.throws(
    () => openStore({ role: "gateway", stateDir: first, create: true }),
    /contender parent sync/,
  );
  assert.equal(fs.existsSync(`${first}/state.sqlite`), false);
} else throw new Error("Unknown storage child mode");
