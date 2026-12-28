/// <reference types="node" />
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openStore } from "../../packages/process-storage/src/index.ts";

export type NativeKey = { privateKeyPem: string; csrPem: string };
function openssl(args: string[], cwd: string): void {
  execFileSync("openssl", args, { cwd, timeout: 5000, stdio: "ignore" });
}
export function nativeKey(): NativeKey {
  const dir = mkdtempSync(join(tmpdir(), "tunnel-key-"));
  try {
    openssl(
      [
        "req",
        "-new",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:P-256",
        "-nodes",
        "-subj",
        "/",
        "-keyout",
        "key.pem",
        "-out",
        "csr.pem",
      ],
      dir,
    );
    return {
      privateKeyPem: readFileSync(join(dir, "key.pem"), "utf8"),
      csrPem: readFileSync(join(dir, "csr.pem"), "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function tlsMaterial(): { key: Buffer; ca: Buffer } {
  const dir = mkdtempSync(join(tmpdir(), "tunnel-tls-"));
  try {
    openssl(
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:P-256",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=agent.example.test",
        "-addext",
        "subjectAltName=DNS:agent.example.test",
        "-keyout",
        "key.pem",
        "-out",
        "cert.pem",
      ],
      dir,
    );
    return { key: readFileSync(join(dir, "key.pem")), ca: readFileSync(join(dir, "cert.pem")) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// Provision a genuinely short-lived synthetic credential through the storage contract.
// No clock, verifier, transport or production expiry override is used.
export function expiringCredential(
  stateDir: string,
  lifetimeMs: number,
): NativeKey & { agentId: string; certificatePem: string; expiresAt: number } {
  const key = nativeKey();
  const dir = mkdtempSync(join(tmpdir(), "tunnel-expiry-"));
  const store = openStore({ role: "gateway", stateDir });
  try {
    const issuer = store.transaction((tx) => tx.readIssuer());
    assert.ok(issuer, "Synthetic registry issuer exists");
    const agentId = randomUUID();
    const now = Date.now();
    const expiresAt = Math.floor((now + lifetimeMs) / 1000) * 1000;
    const date = (ms: number): string =>
      new Date(ms).toISOString().replaceAll(/[-:]/g, "").replace("T", "").slice(0, 14) + "Z";
    writeFileSync(join(dir, "ca.key"), issuer.privateKeyPem, { mode: 0o600 });
    writeFileSync(join(dir, "ca.pem"), issuer.issuerCertificatePem);
    writeFileSync(join(dir, "csr.pem"), key.csrPem);
    writeFileSync(join(dir, "index"), "");
    writeFileSync(join(dir, "serial"), "01\n");
    writeFileSync(
      join(dir, "ca.cnf"),
      `[ca]\ndefault_ca=fixture\n[fixture]\ndatabase=index\nserial=serial\nnew_certs_dir=.\ncertificate=ca.pem\nprivate_key=ca.key\ndefault_md=sha256\npolicy=policy\nx509_extensions=leaf\n[policy]\ncommonName=supplied\n[leaf]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=clientAuth\nsubjectAltName=URI:urn:agent-gateway:agent:${agentId}\nsubjectKeyIdentifier=none\nauthorityKeyIdentifier=none\n`,
    );
    openssl(
      [
        "ca",
        "-batch",
        "-notext",
        "-config",
        "ca.cnf",
        "-in",
        "csr.pem",
        "-out",
        "leaf.pem",
        "-subj",
        `/CN=${agentId}`,
        "-startdate",
        date(now - 60000),
        "-enddate",
        date(expiresAt),
      ],
      dir,
    );
    const certificatePem = readFileSync(join(dir, "leaf.pem"), "utf8");
    const cert = new X509Certificate(certificatePem);
    const tokenDigest = createHash("sha256").update(randomBytes(32)).digest("hex");
    store.transaction((tx) => {
      assert.ok(tx.issueLink({ id: randomUUID(), tokenDigest, now }));
      assert.equal(
        tx.consumeLink(
          {
            tokenDigest,
            agentId,
            certificatePem,
            issuerCertificatePem: issuer.issuerCertificatePem,
            expiresAt,
            spkiSha256: createHash("sha256")
              .update(cert.publicKey.export({ type: "spki", format: "der" }))
              .digest("hex"),
          },
          now,
        ),
        "registered",
      );
    });
    return { ...key, agentId, certificatePem, expiresAt };
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
