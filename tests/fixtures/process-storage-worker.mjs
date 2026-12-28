import { DatabaseSync } from "node:sqlite";
import { readSync, writeSync, writeFileSync, statSync } from "node:fs";
import { createTransactions } from "../../packages/process-storage/src/transaction.ts";

const [file, mode, payloadMode] = process.argv.slice(2);
const payload = (id, size) =>
  Buffer.from(
    Array.from({ length: size }, (_, i) => (i * 31 + (id === "baseline" ? 17 : 83)) % 256),
  );
const schema = [
  "CREATE TABLE identity(value TEXT PRIMARY KEY) STRICT",
  "CREATE TABLE parent(id TEXT PRIMARY KEY, payload BLOB) STRICT",
  "CREATE TABLE child(id TEXT PRIMARY KEY, parent_id TEXT REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED) STRICT",
];
if (mode === "read") {
  const db = new DatabaseSync(file);
  try {
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
      throw new Error("Fixture integrity failure");
    const actual = db
      .prepare("SELECT sql FROM sqlite_schema WHERE type='table' ORDER BY name")
      .all()
      .map((r) => r.sql)
      .sort((left, right) => left.localeCompare(right));
    if (JSON.stringify(actual) !== JSON.stringify(schema.toSorted()))
      throw new Error("Fixture schema mismatch");
    if (db.prepare("PRAGMA foreign_key_check").all().length)
      throw new Error("Fixture relation failure");
    const identity = db.prepare("SELECT value FROM identity").all();
    if (identity.length !== 1 || identity[0].value !== "synthetic-storage-fixture-v1")
      throw new Error("Fixture identity mismatch");
    const counts = (id) => ({
      parents: db.prepare("SELECT count(*) AS n FROM parent WHERE id=?").get(id).n,
      children: db.prepare("SELECT count(*) AS n FROM child WHERE parent_id=?").get(id).n,
    });
    if (
      db.prepare("SELECT count(*) AS n FROM parent").get().n !==
      counts("baseline").parents + counts("attempt").parents
    )
      throw new Error("Unexpected fixture rows");
    const verifyPayload = (id, size) => {
      const row = db.prepare("SELECT payload FROM parent WHERE id=?").get(id);
      const children = db
        .prepare("SELECT id FROM child WHERE parent_id=? ORDER BY id")
        .all(id)
        .map((r) => r.id);
      if (!row) {
        if (children.length) throw new Error("Orphan fixture payload");
        return null;
      }
      if (
        !Buffer.from(row.payload).equals(payload(id, size)) ||
        JSON.stringify(children) !== JSON.stringify([id + "-a", id + "-b"])
      )
        throw new Error("Fixture exact bytes or relations mismatch");
      return row.payload.length;
    };
    const baselineBytes = verifyPayload("baseline", 257);
    const attemptBytes = verifyPayload("attempt", payloadMode === "expanded" ? 1048576 : 513);
    console.log(
      JSON.stringify({
        identity: identity[0].value,
        payloadsExact: true,
        baselineBytes,
        attemptBytes,
        baseline: counts("baseline"),
        attempt: counts("attempt"),
      }),
    );
  } finally {
    db.close();
  }
} else {
  const db = new DatabaseSync(file);
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA wal_autocheckpoint=0",
  );
  if (
    db.prepare("PRAGMA journal_mode").get().journal_mode !== "wal" ||
    db.prepare("PRAGMA synchronous").get().synchronous !== 2
  )
    throw new Error("Fixture writer settings");
  db.exec(schema.join(";"));
  db.prepare("INSERT INTO identity VALUES (?)").run("synthetic-storage-fixture-v1");
  const engine = createTransactions(db, {
    parent: (id, size) => db.prepare("INSERT INTO parent VALUES (?, ?)").run(id, payload(id, size)),
    grow: (id) =>
      db.prepare("UPDATE parent SET payload=? WHERE id=?").run(payload(id, 1048576), id),
    child: (id, parent) => db.prepare("INSERT INTO child VALUES (?, ?)").run(id, parent),
  });
  const rows = (tx, id, size) => {
    tx.parent(id, size);
    tx.child(id + "-a", id);
    tx.child(id + "-b", id);
  };
  engine.transaction((tx) => rows(tx, "baseline", 257));
  const barrier = (gate) => {
    writeSync(1, "GATE " + gate + "\n");
    const b = Buffer.alloc(1);
    if (readSync(0, b, 0, 1, null) !== 1) throw new Error("Closed crash gate");
  };
  if (mode === "full") {
    const pages = db.prepare("PRAGMA page_count").get().page_count;
    if (db.prepare("PRAGMA max_page_count=" + pages).get().max_page_count !== pages)
      throw new Error("Capacity limit unavailable");
  }
  if (["write", "sync", "control"].includes(mode) && process.env.STORAGE_ARM) {
    const s = statSync(file + "-wal", { bigint: true });
    writeFileSync(process.env.STORAGE_ARM, s.dev + " " + s.ino + "\n", { mode: 0o600, flag: "wx" });
  }
  try {
    engine.transaction((tx) => {
      rows(tx, "attempt", 513);
      if (mode === "full" || mode === "full-control") tx.grow("attempt");
      if (mode === "before-commit") barrier(mode);
    });
    if (mode === "after-commit") barrier(mode);
    writeSync(3, "ACK attempt\n");
    if (mode === "after-ack") barrier(mode);
    writeSync(1, JSON.stringify({ success: true }) + "\n");
  } catch (error) {
    let retired = false;
    try {
      engine.transaction(() => "must refuse");
    } catch (failure) {
      retired = /retired/.test(failure.message);
    }
    writeSync(1, JSON.stringify({ code: error.errcode, retired }) + "\n");
  } finally {
    engine.close();
  }
}
