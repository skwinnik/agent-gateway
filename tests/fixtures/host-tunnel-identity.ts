import { expiringCredential } from "./tunnel-credentials.ts";
import { createIssuer } from "../../apps/gateway/src/enrollment-crypto.ts";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { createHash, X509Certificate } from "node:crypto";
import { openStore } from "../../packages/process-storage/src/index.ts";
import { certificateFixture } from "../../apps/agent-host/src/synthetic-certificate.test-fixture.ts";

export type HostCredential = {
  privateKeyPem: string;
  agentId: string;
  certificatePem: string;
  issuerCertificatePem: string;
};
export async function syntheticHostCredential(): Promise<HostCredential> {
  const value = await certificateFixture();
  return { privateKeyPem: value.privateKeyPem, ...value.response };
}
export function saveHostCredential(stateDir: string, identity: HostCredential): void {
  const store = openStore({ role: "agent-host", stateDir, create: true });
  const origin = "https://agent.example.test";
  try {
    store.transaction((tx) =>
      tx.beginHostIdentity({ origin, privateKeyPem: identity.privateKeyPem }),
    );
    store.transaction((tx) =>
      tx.completeHostIdentity({
        ...identity,
        origin,
        issuerFingerprint: createHash("sha256")
          .update(new X509Certificate(identity.issuerCertificatePem).raw)
          .digest("hex"),
      }),
    );
  } finally {
    store.close();
  }
}

export async function expiringHostCredential(
  lifetimeMs: number,
): Promise<HostCredential & { expiresAt: number }> {
  const directory = mkdtempSync(join(tmpdir(), "host-tunnel-expiry-"));
  try {
    const issuer = await createIssuer();
    const store = openStore({ role: "gateway", stateDir: directory, create: true });
    try {
      store.transaction((tx) => tx.initializeRegistry(issuer));
    } finally {
      store.close();
    }
    return {
      ...expiringCredential(directory, lifetimeMs),
      issuerCertificatePem: issuer.issuerCertificatePem,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
