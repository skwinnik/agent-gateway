import type { DatabaseSync } from "node:sqlite";
import { createHash, createPrivateKey, X509Certificate } from "node:crypto";
import { validHostOrigin } from "./host-origin.ts";
import { hostSchema, maxDatabaseBytes, validate } from "./schema.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha256 = /^[0-9a-f]{64}$/;
const certificate =
  /^-----BEGIN CERTIFICATE-----\r?\n(?:[A-Za-z0-9+/=]{1,64}\r?\n)+-----END CERTIFICATE-----\r?\n?$/;
export type HostIdentity =
  | { state: "pending"; origin: string; privateKeyPem: string }
  | {
      state: "enrolled";
      origin: string;
      privateKeyPem: string;
      agentId: string;
      certificatePem: string;
      issuerCertificatePem: string;
      issuerFingerprint: string;
    };
export type HostOperations = {
  readHostIdentity(): HostIdentity | null;
  beginHostIdentity(input: { origin: string; privateKeyPem: string }): void;
  completeHostIdentity(input: {
    origin: string;
    agentId: string;
    certificatePem: string;
    issuerCertificatePem: string;
    issuerFingerprint: string;
  }): void;
};

function origin(value: unknown): asserts value is string {
  if (!validHostOrigin(value)) throw new Error("Invalid host origin");
}
function key(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length > 8192 ||
    !/^-----BEGIN PRIVATE KEY-----\r?\n/.test(value)
  )
    throw new Error("Invalid host identity key");
  try {
    const parsed = createPrivateKey(value);
    if (
      parsed.asymmetricKeyType !== "ec" ||
      parsed.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    )
      throw new Error("Invalid host identity key");
  } catch {
    throw new Error("Invalid host identity key");
  }
}
function requireHost(db: DatabaseSync, version: 1 | 2): void {
  const row = db.prepare("SELECT role, schema_version FROM storage_metadata").get();
  if (row?.role !== "agent-host" || row.schema_version !== version)
    throw new Error("Host identity unavailable");
}
export function hostOperations(db: DatabaseSync): HostOperations {
  return {
    readHostIdentity(): HostIdentity | null {
      const meta = db.prepare("SELECT role, schema_version FROM storage_metadata").get();
      if (meta?.role !== "agent-host") throw new Error("Wrong storage role");
      if (meta.schema_version === 1) return null;
      requireHost(db, 2);
      const row = db.prepare("SELECT * FROM host_identity WHERE singleton=1").get();
      if (!row) return null;
      if (typeof row.origin !== "string" || typeof row.private_key_pem !== "string")
        throw new Error("Invalid host identity");
      if (row.state === "pending")
        return { state: "pending", origin: row.origin, privateKeyPem: row.private_key_pem };
      if (
        row.state !== "enrolled" ||
        typeof row.agent_id !== "string" ||
        typeof row.certificate_pem !== "string" ||
        typeof row.issuer_certificate_pem !== "string" ||
        typeof row.issuer_fingerprint !== "string"
      )
        throw new Error("Invalid host identity");
      return {
        state: "enrolled",
        origin: row.origin,
        privateKeyPem: row.private_key_pem,
        agentId: row.agent_id,
        certificatePem: row.certificate_pem,
        issuerCertificatePem: row.issuer_certificate_pem,
        issuerFingerprint: row.issuer_fingerprint,
      };
    },
    beginHostIdentity(input: { origin: string; privateKeyPem: string }): void {
      requireHost(db, 1);
      origin(input?.origin);
      key(input?.privateKeyPem);
      db.exec(hostSchema.join(";"));
      db.prepare(
        "INSERT INTO host_identity (singleton, state, origin, private_key_pem) VALUES (1, 'pending', ?, ?)",
      ).run(input.origin, input.privateKeyPem);
      db.exec("PRAGMA user_version=2");
      db.prepare("UPDATE storage_metadata SET schema_version=2 WHERE singleton=1").run();
      const pages = db.prepare("PRAGMA page_count").get()?.page_count;
      const size = db.prepare("PRAGMA page_size").get()?.page_size;
      if (typeof pages !== "number" || typeof size !== "number" || pages * size > maxDatabaseBytes)
        throw new Error("Storage database size limit");
      validate(db, "agent-host");
    },
    completeHostIdentity(input: {
      origin: string;
      agentId: string;
      certificatePem: string;
      issuerCertificatePem: string;
      issuerFingerprint: string;
    }): void {
      requireHost(db, 2);
      origin(input?.origin);
      if (
        typeof input.agentId !== "string" ||
        !uuid.test(input.agentId) ||
        typeof input.issuerFingerprint !== "string" ||
        !sha256.test(input.issuerFingerprint) ||
        typeof input.certificatePem !== "string" ||
        input.certificatePem.length > 8192 ||
        !certificate.test(input.certificatePem) ||
        typeof input.issuerCertificatePem !== "string" ||
        input.issuerCertificatePem.length > 8192 ||
        !certificate.test(input.issuerCertificatePem)
      )
        throw new Error("Invalid host identity");
      const pending = db
        .prepare(
          "SELECT private_key_pem FROM host_identity WHERE singleton=1 AND state='pending' AND origin=?",
        )
        .get(input.origin);
      if (typeof pending?.private_key_pem !== "string")
        throw new Error("Host identity not pending for origin");
      try {
        const leaf = new X509Certificate(input.certificatePem);
        const issuer = new X509Certificate(input.issuerCertificatePem);
        if (
          !leaf.checkPrivateKey(createPrivateKey(pending.private_key_pem)) ||
          !leaf.checkIssued(issuer) ||
          !leaf.verify(issuer.publicKey) ||
          leaf.ca ||
          !issuer.ca ||
          !issuer.verify(issuer.publicKey) ||
          leaf.subject !== `CN=${input.agentId}` ||
          leaf.subjectAltName !== `URI:urn:agent-gateway:agent:${input.agentId}` ||
          Date.parse(leaf.validFrom) > Date.now() ||
          Date.parse(leaf.validTo) < Date.now() ||
          createHash("sha256").update(issuer.raw).digest("hex") !== input.issuerFingerprint
        )
          throw new Error("Invalid host identity");
      } catch {
        throw new Error("Invalid host identity");
      }
      const result = db
        .prepare(
          "UPDATE host_identity SET state='enrolled', agent_id=?, certificate_pem=?, issuer_certificate_pem=?, issuer_fingerprint=? WHERE singleton=1 AND state='pending' AND origin=?",
        )
        .run(
          input.agentId,
          input.certificatePem,
          input.issuerCertificatePem,
          input.issuerFingerprint,
          input.origin,
        );
      if (result.changes !== 1) throw new Error("Host identity not pending for origin");
      const pages = db.prepare("PRAGMA page_count").get()?.page_count;
      const size = db.prepare("PRAGMA page_size").get()?.page_size;
      if (typeof pages !== "number" || typeof size !== "number" || pages * size > maxDatabaseBytes)
        throw new Error("Storage database size limit");
    },
  };
}
