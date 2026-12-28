export const applicationId = 0x41475053;
// Bound the metadata database, including pages committed only in WAL.
// WAL history itself may be much larger while a reader pins old frames.
export const maxDatabaseBytes = 8 * 1024 * 1024;
export const schema =
  "CREATE TABLE storage_metadata (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), application TEXT NOT NULL, schema_version INTEGER NOT NULL, role TEXT NOT NULL, identity TEXT NOT NULL, generation INTEGER NOT NULL) STRICT";

export function validate(db: DatabaseSync, role: StorageRole): StorageMetadata {
  const scalar = (sql: string): unknown => {
    const row = db.prepare(sql).get();
    return row ? Object.values(row)[0] : undefined;
  };
  const pages = scalar("PRAGMA page_count");
  const pageSize = scalar("PRAGMA page_size");
  if (typeof pages !== "number" || typeof pageSize !== "number")
    throw new Error("Invalid storage size");
  if (pages * pageSize > maxDatabaseBytes) throw new Error("Storage database size limit");
  if (
    scalar("PRAGMA application_id") !== applicationId ||
    scalar("PRAGMA user_version") !== 1 ||
    scalar("PRAGMA journal_mode") !== "wal"
  )
    throw new Error("Unsupported storage headers");
  const objects = db
    .prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY name")
    .all();
  if (
    objects.length !== 1 ||
    objects[0].type !== "table" ||
    objects[0].name !== "storage_metadata" ||
    objects[0].tbl_name !== "storage_metadata" ||
    objects[0].sql !== schema
  )
    throw new Error("Unsupported storage schema");
  const checks = db.prepare("PRAGMA integrity_check").all();
  if (checks.length !== 1 || checks[0].integrity_check !== "ok")
    throw new Error("Invalid storage integrity");
  const rows = db.prepare("SELECT * FROM storage_metadata").all();
  const r = rows[0];
  if (
    rows.length !== 1 ||
    !r ||
    r.singleton !== 1 ||
    r.application !== "agent-gateway-process-storage" ||
    r.schema_version !== 1 ||
    r.role !== role ||
    typeof r.identity !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(r.identity) ||
    !Number.isSafeInteger(r.generation) ||
    typeof r.generation !== "number" ||
    r.generation < 0 ||
    r.generation >= Number.MAX_SAFE_INTEGER
  )
    throw new Error("Invalid storage metadata");
  return Object.freeze({
    role,
    schemaVersion: 1,
    identity: r.identity,
    generation: r.generation,
    journalMode: "wal",
  });
}
import type { DatabaseSync } from "node:sqlite";
import type { StorageRole, StorageMetadata } from "./types.ts";
