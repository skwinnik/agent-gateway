import { createHash, createPrivateKey, X509Certificate } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { gatewaySchema, maxDatabaseBytes, validate } from "./schema.ts";
import { migrateGatewayReplay } from "./replay.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = /^[0-9a-f]{64}$/;
const pem =
  /^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/=]{1,64}\r?\n)+-----END CERTIFICATE-----\r?\n?$/;
export type IssuerInput = { privateKeyPem: string; issuerCertificatePem: string };
export type RegistrySnapshot = {
  defaultTtlMinutes: number;
  links: { id: string; createdAt: number; expiresAt: number }[];
  agents: { id: string; createdAt: number; disabled: boolean; online: false }[];
};
export type EnrollmentInput = {
  tokenDigest: string;
  agentId: string;
  spkiSha256: string;
  certificatePem: string;
  issuerCertificatePem: string;
  expiresAt: number;
};
export type RegistryOperations = {
  readIssuer(): IssuerInput | null;
  initializeRegistry(input: IssuerInput): void;
  registrySnapshot(now: number): RegistrySnapshot;
  setDefaultTtl(ttlMinutes: number): void;
  issueLink(input: {
    id: string;
    tokenDigest: string;
    now: number;
  }): { id: string; expiresAt: number } | null;
  revokeLink(id: string, now: number): boolean;
  setAgentDisabled(id: string, disabled: boolean): boolean;
  canEnroll(tokenDigest: string, now: number): boolean;
  consumeLink(input: EnrollmentInput, now: number): "registered" | "denied" | "capacity";
};

function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function requireInteger(value: unknown): asserts value is number {
  if (!integer(value)) throw new Error("Invalid registry input");
}
function requireUuid(value: unknown): asserts value is string {
  if (typeof value !== "string" || !uuid.test(value)) throw new Error("Invalid registry input");
}
function requireDigest(value: unknown): asserts value is string {
  if (typeof value !== "string" || !digest.test(value)) throw new Error("Invalid registry input");
}
function certificate(value: unknown): X509Certificate {
  if (typeof value !== "string" || value.length > 8192 || !pem.test(value))
    throw new Error("Invalid registry certificate");
  try {
    return new X509Certificate(value);
  } catch {
    throw new Error("Invalid registry certificate");
  }
}
function issuer(input: IssuerInput): void {
  if (typeof input?.privateKeyPem !== "string" || input.privateKeyPem.length > 8192)
    throw new Error("Invalid registry issuer");
  try {
    const key = createPrivateKey(input.privateKeyPem);
    const cert = certificate(input.issuerCertificatePem);
    if (
      key.asymmetricKeyType !== "ec" ||
      key.asymmetricKeyDetails?.namedCurve !== "prime256v1" ||
      !cert.checkPrivateKey(key) ||
      !cert.ca ||
      !cert.verify(cert.publicKey) ||
      cert.subject !== "CN=Agent Gateway Enrollment CA" ||
      cert.issuer !== cert.subject ||
      cert.publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    )
      throw new Error("Invalid registry issuer");
  } catch {
    throw new Error("Invalid registry issuer");
  }
}
function requireGateway(db: DatabaseSync): void {
  const row = db.prepare("SELECT role, schema_version FROM storage_metadata").get();
  if (
    row?.role !== "gateway" ||
    (row.schema_version !== 2 && row.schema_version !== 3 && row.schema_version !== 4)
  )
    throw new Error("Gateway registry unavailable");
}
function withinSize(db: DatabaseSync): boolean {
  const pages = db.prepare("PRAGMA page_count").get()?.page_count;
  const size = db.prepare("PRAGMA page_size").get()?.page_size;
  return typeof pages === "number" && typeof size === "number" && pages * size <= maxDatabaseBytes;
}
function requireSize(db: DatabaseSync): void {
  if (!withinSize(db)) throw new Error("Storage database size limit");
}
function linkRow(row: Record<string, unknown>): RegistrySnapshot["links"][number] {
  if (
    typeof row.id !== "string" ||
    !uuid.test(row.id) ||
    !integer(row.created_at) ||
    !integer(row.expires_at)
  )
    throw new Error("Invalid registry state");
  return { id: row.id, createdAt: row.created_at, expiresAt: row.expires_at };
}
function agentRow(row: Record<string, unknown>): RegistrySnapshot["agents"][number] {
  if (
    typeof row.id !== "string" ||
    !uuid.test(row.id) ||
    !integer(row.created_at) ||
    (row.disabled !== 0 && row.disabled !== 1)
  )
    throw new Error("Invalid registry state");
  return { id: row.id, createdAt: row.created_at, disabled: row.disabled === 1, online: false };
}
function prepareLeaf(input: EnrollmentInput, issuerPem: string, now: number): void {
  requireUuid(input.agentId);
  requireDigest(input.spkiSha256);
  requireInteger(input.expiresAt);
  if (input.issuerCertificatePem !== issuerPem) throw new Error("Invalid registry certificate");
  const cert = certificate(input.certificatePem);
  const ca = certificate(issuerPem);
  const spki = createHash("sha256")
    .update(cert.publicKey.export({ type: "spki", format: "der" }))
    .digest("hex");
  if (
    cert.ca ||
    !cert.verify(ca.publicKey) ||
    !cert.checkIssued(ca) ||
    cert.publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1" ||
    spki !== input.spkiSha256 ||
    cert.subject !== `CN=${input.agentId}` ||
    cert.subjectAltName !== `URI:urn:agent-gateway:agent:${input.agentId}` ||
    Date.parse(cert.validFrom) > now ||
    Date.parse(cert.validTo) < now ||
    input.expiresAt > Date.parse(cert.validTo) + 999
  )
    throw new Error("Invalid registry certificate");
}

export function registryOperations(db: DatabaseSync): RegistryOperations {
  return {
    readIssuer(): IssuerInput | null {
      const meta = db.prepare("SELECT role, schema_version FROM storage_metadata").get();
      if (meta?.role !== "gateway") throw new Error("Wrong storage role");
      if (meta.schema_version === 1) return null;
      requireGateway(db);
      const row = db
        .prepare("SELECT private_key_pem, certificate_pem FROM issuer WHERE singleton=1")
        .get();
      if (typeof row?.private_key_pem !== "string" || typeof row.certificate_pem !== "string")
        throw new Error("Invalid registry issuer");
      return { privateKeyPem: row.private_key_pem, issuerCertificatePem: row.certificate_pem };
    },
    initializeRegistry(input: IssuerInput): void {
      const meta = db.prepare("SELECT role, schema_version FROM storage_metadata").get();
      if (meta?.role !== "gateway" || meta.schema_version !== 1)
        throw new Error("Registry already initialized or wrong role");
      issuer(input);
      db.exec(gatewaySchema.join(";"));
      db.prepare("INSERT INTO registry_defaults VALUES (1, 15)").run();
      db.prepare("INSERT INTO issuer VALUES (1, ?, ?)").run(
        input.privateKeyPem,
        input.issuerCertificatePem,
      );
      db.exec("PRAGMA user_version=2");
      db.prepare("UPDATE storage_metadata SET schema_version=2 WHERE singleton=1").run();
      requireSize(db);
      validate(db, "gateway");
      migrateGatewayReplay(db);
    },
    registrySnapshot(now: number): RegistrySnapshot {
      requireGateway(db);
      requireInteger(now);
      const ttl = db
        .prepare("SELECT ttl_minutes FROM registry_defaults WHERE singleton=1")
        .get()?.ttl_minutes;
      if (typeof ttl !== "number") throw new Error("Invalid registry defaults");
      const links = db
        .prepare(
          "SELECT id, created_at, expires_at FROM enrollment_links WHERE revoked=0 AND expires_at>? ORDER BY created_at, id",
        )
        .all(now);
      const agents = db
        .prepare("SELECT id, created_at, disabled FROM agents ORDER BY created_at, id")
        .all();
      const result: RegistrySnapshot = {
        defaultTtlMinutes: ttl,
        links: links.map(linkRow),
        agents: agents.map(agentRow),
      };
      if (Buffer.byteLength(JSON.stringify(result)) > 128 * 1024)
        throw new Error("Registry response size limit");
      return result;
    },
    setDefaultTtl(ttlMinutes: number): void {
      requireGateway(db);
      if (!integer(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 60)
        throw new Error("Invalid registry TTL");
      db.prepare("UPDATE registry_defaults SET ttl_minutes=? WHERE singleton=1").run(ttlMinutes);
    },
    issueLink(input: {
      id: string;
      tokenDigest: string;
      now: number;
    }): { id: string; expiresAt: number } | null {
      requireGateway(db);
      requireUuid(input?.id);
      requireDigest(input?.tokenDigest);
      requireInteger(input?.now);
      const count = db
        .prepare("SELECT count(*) AS n FROM enrollment_links WHERE revoked=0 AND expires_at>?")
        .get(input.now)?.n;
      if (typeof count !== "number" || count >= 100) return null;
      const ttl = db
        .prepare("SELECT ttl_minutes FROM registry_defaults WHERE singleton=1")
        .get()?.ttl_minutes;
      if (typeof ttl !== "number") throw new Error("Invalid registry defaults");
      const expiresAt = input.now + ttl * 60000;
      if (!Number.isSafeInteger(expiresAt)) throw new Error("Invalid registry time");
      db.exec("SAVEPOINT issue_link");
      try {
        db.prepare("DELETE FROM enrollment_links WHERE revoked=1 OR expires_at<=?").run(input.now);
        db.prepare(
          "INSERT INTO enrollment_links (id, token_digest, created_at, expires_at) VALUES (?, ?, ?, ?)",
        ).run(input.id, input.tokenDigest, input.now, expiresAt);
        if (!withinSize(db)) {
          db.exec("ROLLBACK TO issue_link; RELEASE issue_link");
          return null;
        }
        db.exec("RELEASE issue_link");
        return { id: input.id, expiresAt };
      } catch (error) {
        db.exec("ROLLBACK TO issue_link; RELEASE issue_link");
        throw error;
      }
    },
    revokeLink(id: string, now: number): boolean {
      requireGateway(db);
      requireUuid(id);
      requireInteger(now);
      return (
        db
          .prepare(
            "UPDATE enrollment_links SET revoked=1 WHERE id=? AND revoked=0 AND expires_at>?",
          )
          .run(id, now).changes === 1
      );
    },
    setAgentDisabled(id: string, disabled: boolean): boolean {
      requireGateway(db);
      requireUuid(id);
      if (typeof disabled !== "boolean") throw new Error("Invalid registry input");
      const version = db
        .prepare("SELECT schema_version FROM storage_metadata WHERE singleton=1")
        .get()?.schema_version;
      const sql =
        version === 4
          ? "UPDATE agents SET disabled=?, eligibility_incarnation=eligibility_incarnation+1 WHERE id=? AND disabled<>?"
          : "UPDATE agents SET disabled=? WHERE id=? AND disabled<>?";
      const changed = db.prepare(sql).run(disabled ? 1 : 0, id, disabled ? 1 : 0).changes;
      return changed === 1 || !!db.prepare("SELECT 1 FROM agents WHERE id=?").get(id);
    },
    canEnroll(tokenDigest: string, now: number): boolean {
      requireGateway(db);
      requireDigest(tokenDigest);
      requireInteger(now);
      return !!db
        .prepare(
          "SELECT 1 FROM enrollment_links WHERE token_digest=? AND revoked=0 AND expires_at>?",
        )
        .get(tokenDigest, now);
    },
    consumeLink(input: EnrollmentInput, now: number): "registered" | "denied" | "capacity" {
      requireGateway(db);
      requireDigest(input?.tokenDigest);
      requireInteger(now);
      const row = db
        .prepare(
          "SELECT expires_at FROM enrollment_links WHERE token_digest=? AND revoked=0 AND expires_at>?",
        )
        .get(input.tokenDigest, now);
      if (!row) return "denied";
      requireInteger(input.expiresAt);
      if (input.expiresAt <= now) return "denied";
      const count = db.prepare("SELECT count(*) AS n FROM agents").get()?.n;
      if (typeof count !== "number" || count >= 1000) return "capacity";
      const issuerPem = db
        .prepare("SELECT certificate_pem FROM issuer WHERE singleton=1")
        .get()?.certificate_pem;
      if (typeof issuerPem !== "string") throw new Error("Invalid registry issuer");
      prepareLeaf(input, issuerPem, now);
      db.exec("SAVEPOINT consume_link");
      try {
        db.prepare(
          "INSERT INTO agents (id, spki_sha256, certificate_pem, created_at, certificate_fingerprint) VALUES (?, ?, ?, ?, ?)",
        ).run(
          input.agentId,
          input.spkiSha256,
          input.certificatePem,
          now,
          createHash("sha256").update(new X509Certificate(input.certificatePem).raw).digest("hex"),
        );
        db.prepare("DELETE FROM enrollment_links WHERE token_digest=?").run(input.tokenDigest);
        if (!withinSize(db)) {
          db.exec("ROLLBACK TO consume_link; RELEASE consume_link");
          return "capacity";
        }
        db.exec("RELEASE consume_link");
        return "registered";
      } catch (error) {
        db.exec("ROLLBACK TO consume_link; RELEASE consume_link");
        throw error;
      }
    },
  };
}
