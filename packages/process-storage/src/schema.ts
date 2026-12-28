import type { DatabaseSync } from "node:sqlite";
import type { StorageRole, StorageMetadata } from "./types.ts";
import { validateProductRows } from "./validate-rows.ts";

export const applicationId = 0x41475053;
// Bound the metadata database, including pages committed only in WAL.
// WAL history itself may be much larger while a reader pins old frames.
export const maxDatabaseBytes = 8 * 1024 * 1024;
export const schema =
  "CREATE TABLE storage_metadata (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), application TEXT NOT NULL, schema_version INTEGER NOT NULL, role TEXT NOT NULL, identity TEXT NOT NULL, generation INTEGER NOT NULL) STRICT";

export const gatewaySchema = [
  "CREATE TABLE registry_defaults (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), ttl_minutes INTEGER NOT NULL CHECK (ttl_minutes BETWEEN 1 AND 60)) STRICT",
  "CREATE TABLE enrollment_links (id TEXT PRIMARY KEY, token_digest TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1))) STRICT",
  "CREATE TABLE agents (id TEXT PRIMARY KEY, spki_sha256 TEXT NOT NULL, certificate_pem TEXT NOT NULL, created_at INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1))) STRICT",
  "CREATE TABLE issuer (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), private_key_pem TEXT NOT NULL, certificate_pem TEXT NOT NULL) STRICT",
];
export const gatewayReplaySchema = [
  "ALTER TABLE agents ADD COLUMN certificate_fingerprint TEXT",
  "CREATE UNIQUE INDEX agents_certificate_fingerprint ON agents(certificate_fingerprint)",
  "CREATE TABLE agent_nonces (fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64 AND fingerprint NOT GLOB '*[^0-9a-f]*'), nonce TEXT NOT NULL CHECK (length(nonce) = 43 AND nonce NOT GLOB '*[^A-Za-z0-9_-]*'), expires_at INTEGER NOT NULL CHECK (expires_at >= 0), PRIMARY KEY (fingerprint, nonce)) STRICT, WITHOUT ROWID",
  "CREATE INDEX agent_nonces_expiry ON agent_nonces(expires_at)",
];
export const gatewayChannelSchema = [
  "ALTER TABLE agents ADD COLUMN eligibility_incarnation INTEGER NOT NULL DEFAULT 1 CHECK (eligibility_incarnation > 0)",
  "CREATE TABLE channels (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)), verifier TEXT UNIQUE, incarnation INTEGER NOT NULL DEFAULT 1 CHECK (incarnation > 0)) STRICT, WITHOUT ROWID",
  "CREATE TABLE channel_chats (channel_id TEXT NOT NULL REFERENCES channels(id), id TEXT NOT NULL, grant_incarnation INTEGER NOT NULL DEFAULT 1 CHECK (grant_incarnation > 0), PRIMARY KEY (channel_id, id)) STRICT, WITHOUT ROWID",
  "CREATE TABLE channel_grants (channel_id TEXT NOT NULL, chat_id TEXT NOT NULL, agent_id TEXT NOT NULL REFERENCES agents(id), PRIMARY KEY (channel_id, chat_id, agent_id), FOREIGN KEY (channel_id, chat_id) REFERENCES channel_chats(channel_id, id)) STRICT, WITHOUT ROWID",
  "CREATE TABLE channel_topics (channel_id TEXT NOT NULL REFERENCES channels(id), id TEXT NOT NULL, parent_chat_id TEXT NOT NULL, PRIMARY KEY (channel_id, id), FOREIGN KEY (channel_id, parent_chat_id) REFERENCES channel_chats(channel_id, id)) STRICT, WITHOUT ROWID",
];
export const hostSchema = [
  "CREATE TABLE host_identity (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), state TEXT NOT NULL CHECK (state IN ('pending', 'enrolled')), origin TEXT NOT NULL, private_key_pem TEXT NOT NULL, agent_id TEXT, certificate_pem TEXT, issuer_certificate_pem TEXT, issuer_fingerprint TEXT, CHECK ((state = 'pending' AND agent_id IS NULL AND certificate_pem IS NULL AND issuer_certificate_pem IS NULL AND issuer_fingerprint IS NULL) OR (state = 'enrolled' AND agent_id IS NOT NULL AND certificate_pem IS NOT NULL AND issuer_certificate_pem IS NOT NULL AND issuer_fingerprint IS NOT NULL))) STRICT",
];

function expectedObjects(version: number, role: StorageRole): unknown[] {
  const sqlite = process.getBuiltinModule("node:sqlite");
  const expected = new sqlite.DatabaseSync(":memory:");
  try {
    expected.exec(
      [
        schema,
        ...(version >= 2 ? (role === "gateway" ? gatewaySchema : hostSchema) : []),
        ...(version >= 3 && role === "gateway" ? gatewayReplaySchema : []),
        ...(version >= 4 && role === "gateway" ? gatewayChannelSchema : []),
      ].join(";"),
    );
    return expected
      .prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY name")
      .all();
  } finally {
    expected.close();
  }
}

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
    ![1, 2, 3, 4].includes(Number(scalar("PRAGMA user_version"))) ||
    scalar("PRAGMA journal_mode") !== "wal"
  )
    throw new Error("Unsupported storage headers");
  const version = scalar("PRAGMA user_version");
  if (
    (version !== 1 && version !== 2 && version !== 3 && version !== 4) ||
    (version === 2 && role === "telegram") ||
    (version >= 3 && role !== "gateway")
  )
    throw new Error("Unsupported storage version");
  const objects = db
    .prepare("SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY name")
    .all();
  if (JSON.stringify(objects) !== JSON.stringify(expectedObjects(version, role)))
    throw new Error("Unsupported storage schema");
  const checks = db.prepare("PRAGMA integrity_check").all();
  if (checks.length !== 1 || checks[0].integrity_check !== "ok")
    throw new Error("Invalid storage integrity");
  if (db.prepare("PRAGMA foreign_key_check").all().length !== 0)
    throw new Error("Invalid storage integrity");
  const rows = db.prepare("SELECT * FROM storage_metadata").all();
  const r = rows[0];
  if (
    rows.length !== 1 ||
    !r ||
    r.singleton !== 1 ||
    r.application !== "agent-gateway-process-storage" ||
    r.schema_version !== version ||
    r.role !== role ||
    typeof r.identity !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(r.identity) ||
    !Number.isSafeInteger(r.generation) ||
    typeof r.generation !== "number" ||
    r.generation < 0 ||
    r.generation >= Number.MAX_SAFE_INTEGER
  )
    throw new Error("Invalid storage metadata");
  validateProductRows(db, role, version);
  return Object.freeze({
    role,
    schemaVersion: version,
    identity: r.identity,
    generation: r.generation,
    journalMode: "wal",
  });
}
