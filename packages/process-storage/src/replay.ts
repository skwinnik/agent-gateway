import { createHash, X509Certificate } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { gatewayReplaySchema, maxDatabaseBytes, validate } from "./schema.ts";

const fingerprintPattern = /^[0-9a-f]{64}$/;
const noncePattern = /^[A-Za-z0-9_-]{43}$/;
const agentIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type AgentCredential = Readonly<{
  agentId: string;
  certificatePem: string;
  spkiSha256: string;
  disabled: boolean;
}>;
export type AgentNonceInput = Readonly<{
  agentId: string;
  fingerprint: string;
  nonce: string;
  expiresAt: number;
  now: number;
}>;
export type ReplayOperations = {
  readAgentCredential(fingerprint: string): AgentCredential | null;
  admitAgentNonce(input: AgentNonceInput): boolean;
};

function safeTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function validNonce(value: unknown): value is string {
  return (
    typeof value === "string" &&
    noncePattern.test(value) &&
    Buffer.from(value, "base64url").length === 32 &&
    Buffer.from(value, "base64url").toString("base64url") === value
  );
}
function requireGatewayReplay(db: DatabaseSync): void {
  const row = db
    .prepare("SELECT role, schema_version FROM storage_metadata WHERE singleton=1")
    .get();
  if (row?.role !== "gateway" || (row.schema_version !== 3 && row.schema_version !== 4))
    throw new Error("Gateway replay unavailable");
}
function withinSize(db: DatabaseSync): boolean {
  const pages = db.prepare("PRAGMA page_count").get()?.page_count;
  const size = db.prepare("PRAGMA page_size").get()?.page_size;
  return typeof pages === "number" && typeof size === "number" && pages * size <= maxDatabaseBytes;
}

export function migrateGatewayReplay(db: DatabaseSync): void {
  const row = db
    .prepare("SELECT role, schema_version FROM storage_metadata WHERE singleton=1")
    .get();
  if (row?.role !== "gateway" || row.schema_version !== 2)
    throw new Error("Gateway migration unavailable");
  db.exec(gatewayReplaySchema.join(";"));
  const rows = db.prepare("SELECT id, certificate_pem FROM agents").all();
  if (rows.length > 1000) throw new Error("Invalid registry state");
  const update = db.prepare("UPDATE agents SET certificate_fingerprint=? WHERE id=?");
  for (const agent of rows) {
    if (typeof agent.id !== "string" || typeof agent.certificate_pem !== "string")
      throw new Error("Invalid registry state");
    const leaf = new X509Certificate(agent.certificate_pem);
    update.run(createHash("sha256").update(leaf.raw).digest("hex"), agent.id);
  }
  db.exec("PRAGMA user_version=3");
  db.prepare("UPDATE storage_metadata SET schema_version=3 WHERE singleton=1").run();
  if (!withinSize(db)) throw new Error("Storage database size limit");
  validate(db, "gateway");
}

export function replayOperations(db: DatabaseSync): ReplayOperations {
  return {
    readAgentCredential(fingerprint: string): AgentCredential | null {
      requireGatewayReplay(db);
      if (typeof fingerprint !== "string" || !fingerprintPattern.test(fingerprint))
        throw new Error("Invalid certificate fingerprint");
      const row = db
        .prepare(
          "SELECT id, certificate_pem, spki_sha256, disabled FROM agents WHERE certificate_fingerprint=?",
        )
        .get(fingerprint);
      if (!row) return null;
      if (
        typeof row.id !== "string" ||
        !agentIdPattern.test(row.id) ||
        typeof row.certificate_pem !== "string" ||
        row.certificate_pem.length > 8192 ||
        typeof row.spki_sha256 !== "string" ||
        !fingerprintPattern.test(row.spki_sha256) ||
        (row.disabled !== 0 && row.disabled !== 1)
      )
        throw new Error("Invalid registry state");
      return {
        agentId: row.id,
        certificatePem: row.certificate_pem,
        spkiSha256: row.spki_sha256,
        disabled: row.disabled === 1,
      };
    },
    admitAgentNonce(input: AgentNonceInput): boolean {
      requireGatewayReplay(db);
      if (
        !input ||
        typeof input.agentId !== "string" ||
        !agentIdPattern.test(input.agentId) ||
        typeof input.fingerprint !== "string" ||
        !fingerprintPattern.test(input.fingerprint) ||
        !validNonce(input.nonce) ||
        !safeTime(input.expiresAt) ||
        !safeTime(input.now)
      )
        throw new Error("Invalid replay input");
      // The proof may be created 30 seconds ahead, live five minutes, and
      // retain its nonce for a further 30 seconds of tolerance.
      if (input.expiresAt < input.now || input.expiresAt - input.now > 360000) return false;
      const current = db
        .prepare("SELECT 1 FROM agents WHERE id=? AND certificate_fingerprint=? AND disabled=0")
        .get(input.agentId, input.fingerprint);
      if (!current) return false;
      db.exec("SAVEPOINT admit_agent_nonce");
      try {
        db.prepare("DELETE FROM agent_nonces WHERE expires_at<?").run(input.now);
        if (
          db
            .prepare("SELECT 1 FROM agent_nonces WHERE fingerprint=? AND nonce=?")
            .get(input.fingerprint, input.nonce)
        ) {
          db.exec("RELEASE admit_agent_nonce");
          return false;
        }
        const count = db.prepare("SELECT count(*) AS n FROM agent_nonces").get()?.n;
        if (typeof count !== "number" || count >= 10000) {
          db.exec("ROLLBACK TO admit_agent_nonce; RELEASE admit_agent_nonce");
          return false;
        }
        db.prepare(
          "INSERT INTO agent_nonces (fingerprint, nonce, expires_at) VALUES (?, ?, ?)",
        ).run(input.fingerprint, input.nonce, input.expiresAt);
        if (!withinSize(db)) {
          db.exec("ROLLBACK TO admit_agent_nonce; RELEASE admit_agent_nonce");
          return false;
        }
        db.exec("RELEASE admit_agent_nonce");
        return true;
      } catch (error) {
        db.exec("ROLLBACK TO admit_agent_nonce; RELEASE admit_agent_nonce");
        throw error;
      }
    },
  };
}
