import { createHash, createPrivateKey, X509Certificate } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { validHostOrigin } from "./host-origin.ts";
import type { StorageRole } from "./types.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = /^[0-9a-f]{64}$/;
function safeTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
export function validateProductRows(db: DatabaseSync, role: StorageRole, version: 1 | 2 | 3): void {
  if (version === 1) return;
  if (role === "gateway") {
    const defaults = db.prepare("SELECT * FROM registry_defaults").all();
    const issuers = db.prepare("SELECT * FROM issuer").all();
    if (
      defaults.length !== 1 ||
      defaults[0].singleton !== 1 ||
      !safeTime(defaults[0].ttl_minutes) ||
      defaults[0].ttl_minutes < 1 ||
      defaults[0].ttl_minutes > 60 ||
      issuers.length !== 1 ||
      issuers[0].singleton !== 1 ||
      typeof issuers[0].private_key_pem !== "string" ||
      issuers[0].private_key_pem.length > 8192 ||
      typeof issuers[0].certificate_pem !== "string" ||
      issuers[0].certificate_pem.length > 8192
    )
      throw new Error("Invalid registry state");
    let issuer: X509Certificate;
    try {
      issuer = new X509Certificate(issuers[0].certificate_pem);
      const key = createPrivateKey(issuers[0].private_key_pem);
      if (
        !issuer.ca ||
        !issuer.verify(issuer.publicKey) ||
        !issuer.checkPrivateKey(key) ||
        issuer.subject !== "CN=Agent Gateway Enrollment CA" ||
        issuer.issuer !== issuer.subject ||
        key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
      )
        throw new Error("Invalid registry state");
    } catch {
      throw new Error("Invalid registry state");
    }
    const links = db.prepare("SELECT * FROM enrollment_links").all();
    if (links.length > 100) throw new Error("Invalid registry state");
    for (const row of links) {
      if (
        typeof row.id !== "string" ||
        !uuid.test(row.id) ||
        typeof row.token_digest !== "string" ||
        !digest.test(row.token_digest) ||
        !safeTime(row.created_at) ||
        !safeTime(row.expires_at) ||
        row.expires_at <= row.created_at ||
        row.expires_at - row.created_at > 60 * 60000 ||
        (row.revoked !== 0 && row.revoked !== 1)
      )
        throw new Error("Invalid registry state");
    }
    const agents = db.prepare("SELECT * FROM agents").all();
    if (agents.length > 1000) throw new Error("Invalid registry state");
    for (const row of agents) {
      if (
        typeof row.id !== "string" ||
        !uuid.test(row.id) ||
        typeof row.spki_sha256 !== "string" ||
        !digest.test(row.spki_sha256) ||
        typeof row.certificate_pem !== "string" ||
        row.certificate_pem.length > 8192 ||
        !safeTime(row.created_at) ||
        (version === 3 &&
          (typeof row.certificate_fingerprint !== "string" ||
            !digest.test(row.certificate_fingerprint))) ||
        (row.disabled !== 0 && row.disabled !== 1)
      )
        throw new Error("Invalid registry state");
      try {
        const cert = new X509Certificate(row.certificate_pem);
        const spki = createHash("sha256")
          .update(cert.publicKey.export({ type: "spki", format: "der" }))
          .digest("hex");
        if (
          cert.ca ||
          !cert.checkIssued(issuer) ||
          !cert.verify(issuer.publicKey) ||
          cert.subject !== `CN=${row.id}` ||
          cert.subjectAltName !== `URI:urn:agent-gateway:agent:${row.id}` ||
          spki !== row.spki_sha256 ||
          (version === 3 &&
            createHash("sha256").update(cert.raw).digest("hex") !== row.certificate_fingerprint)
        )
          throw new Error("Invalid registry state");
      } catch {
        throw new Error("Invalid registry state");
      }
    }
    if (version === 3) {
      const nonces = db.prepare("SELECT fingerprint, nonce, expires_at FROM agent_nonces").all();
      if (nonces.length > 10000) throw new Error("Invalid replay state");
      for (const row of nonces) {
        if (
          typeof row.fingerprint !== "string" ||
          !digest.test(row.fingerprint) ||
          typeof row.nonce !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(row.nonce) ||
          Buffer.from(row.nonce, "base64url").length !== 32 ||
          Buffer.from(row.nonce, "base64url").toString("base64url") !== row.nonce ||
          !safeTime(row.expires_at)
        )
          throw new Error("Invalid replay state");
      }
    }
    return;
  }
  const rows = db.prepare("SELECT * FROM host_identity").all();
  if (
    rows.length !== 1 ||
    rows[0].singleton !== 1 ||
    typeof rows[0].origin !== "string" ||
    !validHostOrigin(rows[0].origin) ||
    typeof rows[0].private_key_pem !== "string" ||
    rows[0].private_key_pem.length > 8192
  )
    throw new Error("Invalid host identity");
  try {
    const key = createPrivateKey(rows[0].private_key_pem);
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1")
      throw new Error("Invalid host identity");
    if (rows[0].state === "enrolled") {
      if (
        typeof rows[0].agent_id !== "string" ||
        !uuid.test(rows[0].agent_id) ||
        typeof rows[0].certificate_pem !== "string" ||
        typeof rows[0].issuer_certificate_pem !== "string" ||
        typeof rows[0].issuer_fingerprint !== "string" ||
        !digest.test(rows[0].issuer_fingerprint)
      )
        throw new Error("Invalid host identity");
      const cert = new X509Certificate(rows[0].certificate_pem);
      const issuer = new X509Certificate(rows[0].issuer_certificate_pem);
      if (
        !cert.checkPrivateKey(key) ||
        !cert.checkIssued(issuer) ||
        !cert.verify(issuer.publicKey) ||
        cert.ca ||
        !issuer.ca ||
        cert.subject !== `CN=${rows[0].agent_id}` ||
        cert.subjectAltName !== `URI:urn:agent-gateway:agent:${rows[0].agent_id}` ||
        createHash("sha256").update(issuer.raw).digest("hex") !== rows[0].issuer_fingerprint
      )
        throw new Error("Invalid host identity");
    }
  } catch {
    throw new Error("Invalid host identity");
  }
}
