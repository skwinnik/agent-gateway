import assert from "node:assert/strict";
import { readFileSync, readdirSync, lstatSync } from "node:fs";
import sqlite from "node:sqlite";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { openStore } from "../../packages/process-storage/src/index.mjs";

const [root, mode] = process.argv.slice(2);
const stateDir = join(root, "verified");
const file = join(stateDir, "state.sqlite");
const NativeDatabase = sqlite.DatabaseSync;
const initial = openStore({ role: "gateway", stateDir, create: true });
const original = initial.metadata;
initial.close();
const inode = lstatSync(file, { bigint: true }).ino;
let expectedBytes = readFileSync(file);
let changed = false;
let locked = false;
let closed = false;
const reads = [];
const replacement = "11111111-1111-4111-8111-111111111111";

// Instrument only this disposable child and original writer. All SQL, locks,
// storage changes and successful readbacks still use the native SQLite engine.
const execute = NativeDatabase.prototype.exec;
const prepare = NativeDatabase.prototype.prepare;
const close = NativeDatabase.prototype.close;
const writers = new WeakSet();
const instrument = {
  exec(sql) {
    if (sql.includes("PRAGMA busy_timeout=0")) writers.add(this);
    if (writers.has(this) && sql === "BEGIN IMMEDIATE" && mode === "identity" && !changed) {
      const other = new NativeDatabase(file);
      try {
        other.prepare("UPDATE storage_metadata SET identity=?").run(replacement);
        assert.equal(other.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy, 0);
      } finally {
        other.close();
      }
      assert.equal(lstatSync(file, { bigint: true }).ino, inode);
      expectedBytes = readFileSync(file);
      changed = true;
    }
    if (writers.has(this) && sql.includes("synchronous=FULL") && mode === "full-failure") {
      // Real connection setting failure: leave the writer in NORMAL.
      return execute.call(this, sql.replace("synchronous=FULL", "synchronous=NORMAL"));
    }
    return execute.call(this, sql);
  },
  prepare(sql) {
    const statement = prepare.call(this, sql);
    if (writers.has(this) && sql === "SELECT * FROM storage_metadata" && mode === "identity") {
      assert.equal(this.isTransaction, true);
      const contender = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import { DatabaseSync } from 'node:sqlite';
         const db = new DatabaseSync(process.argv[1], { timeout: 0 });
         try { db.exec('BEGIN IMMEDIATE'); process.exitCode = 2; }
         catch (error) { if ((error.errcode & 255) !== 5) throw error; }
         finally { db.close(); }`,
          file,
        ],
        { env: {}, encoding: "utf8" },
      );
      assert.equal(contender.status, 0, contender.stderr);
      locked = true;
    }
    if (writers.has(this) && ["PRAGMA journal_mode", "PRAGMA synchronous"].includes(sql)) {
      const get = statement.get.bind(statement);
      statement.get = (...args) => {
        const row = get(...args);
        reads.push({ sql, row: { ...row } });
        // Isolated readback corruption exercises fail-closed verification without
        // changing an existing WAL database into a different journal mode.
        if (mode === "wal-failure" && sql === "PRAGMA journal_mode")
          return { journal_mode: "delete" };
        return row;
      };
    }
    return statement;
  },
  close() {
    close.call(this);
    if (writers.has(this)) closed = true;
  },
};
Object.assign(NativeDatabase.prototype, instrument);
try {
  if (mode === "settings") {
    const later = openStore({ role: "gateway", stateDir });
    assert.equal(later.metadata.generation, original.generation + 1);
    later.close();
  } else {
    assert.throws(
      () => openStore({ role: "gateway", stateDir }),
      mode === "identity" ? /Storage metadata identity changed/ : /WAL\/FULL unavailable/,
    );
  }
} finally {
  Object.assign(NativeDatabase.prototype, { exec: execute, prepare, close });
}
assert.equal(closed, true);
assert.ok(
  reads.some(({ sql, row }) => sql === "PRAGMA journal_mode" && row.journal_mode === "wal"),
);
assert.ok(
  reads.some(
    ({ sql, row }) =>
      sql === "PRAGMA synchronous" && row.synchronous === (mode === "full-failure" ? 1 : 2),
  ),
);
assert.equal(lstatSync(file, { bigint: true }).ino, inode);
assert.deepEqual(readdirSync(stateDir), ["state.sqlite"]);
if (mode !== "settings") assert.deepEqual(readFileSync(file), expectedBytes);
const db = new NativeDatabase(file, { readOnly: true });
try {
  const metadata = db.prepare("SELECT identity, generation FROM storage_metadata").get();
  assert.equal(metadata.identity, mode === "identity" ? replacement : original.identity);
  assert.equal(metadata.generation, original.generation + (mode === "settings" ? 1 : 0));
} finally {
  db.close();
}
if (mode === "identity") assert.ok(changed && locked);
console.log("verified: " + mode);
