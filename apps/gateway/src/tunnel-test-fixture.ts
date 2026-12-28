import { createHash, createPrivateKey, randomBytes, sign, X509Certificate } from "node:crypto";
import { request as httpRequest } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import { CertificationRequest } from "pkijs";
import { createSignature } from "http-message-sig";
import { createIssuer, prepareEnrollment } from "./enrollment-crypto.ts";
import type { RegistryStore, RegistryTransaction, AgentCredential } from "./registry-store.ts";

export async function tunnelIdentity(): Promise<{
  issuer: Awaited<ReturnType<typeof createIssuer>>;
  credential: AgentCredential;
  fingerprint: string;
  proof(nonce?: string, created?: number, expires?: number): Promise<Record<string, string>>;
}> {
  const issuer = await createIssuer();
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const csr = new CertificationRequest();
  await csr.subjectPublicKeyInfo.importKey(keys.publicKey);
  await csr.sign(keys.privateKey, "SHA-256");
  const csrPem = `-----BEGIN CERTIFICATE REQUEST-----\n${Buffer.from(csr.toSchema(true).toBER()).toString("base64")}\n-----END CERTIFICATE REQUEST-----\n`;
  const enrolled = await prepareEnrollment({
    issuer,
    csrPem,
    token: Buffer.alloc(32, 2).toString("base64url"),
    now: Date.now(),
  });
  const fingerprint = createHash("sha256")
    .update(new X509Certificate(enrolled.certificatePem).raw)
    .digest("hex");
  const key = createPrivateKey({
    key: Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)),
    format: "der",
    type: "pkcs8",
  });
  return {
    issuer,
    credential: {
      agentId: enrolled.agentId,
      certificatePem: enrolled.certificatePem,
      spkiSha256: enrolled.spkiSha256,
      disabled: false,
    },
    fingerprint,
    async proof(
      nonce = randomBytes(32).toString("base64url"),
      created = Math.floor(Date.now() / 1000),
      expires = created + 60,
    ) {
      const fields = await createSignature(
        {
          kind: "request",
          method: "GET",
          targetUri: "https://agent.example.test/api/agent/tunnel",
          requestTarget: "/api/agent/tunnel",
          fields: [{ name: "host", value: "agent.example.test" }],
        },
        {
          label: "agent",
          components: ["@method", "@authority", "@path"],
          parameters: { alg: "ecdsa-p256-sha256", keyid: fingerprint, created, expires, nonce },
          signer: {
            algorithm: "ecdsa-p256-sha256",
            sign: (data) => sign("sha256", data, { key, dsaEncoding: "ieee-p1363" }),
          },
        },
      );
      return {
        Host: "agent.example.test",
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        Signature: fields.signature,
        "Signature-Input": fields.signatureInput,
      };
    },
  };
}

export function tunnelStore(identity: Awaited<ReturnType<typeof tunnelIdentity>>): {
  store: RegistryStore;
  tx: RegistryTransaction;
  nonces: Set<string>;
  state: { disabled: boolean; failCommit: boolean; afterCommit?: () => void; onRead?: () => void };
} {
  const nonces = new Set<string>();
  const state: {
    disabled: boolean;
    failCommit: boolean;
    afterCommit?: () => void;
    onRead?: () => void;
  } = { disabled: false, failCommit: false };
  const tx: RegistryTransaction = {
    readAgentCredential: (fingerprint) => {
      state.onRead?.();
      return fingerprint === identity.fingerprint
        ? { ...identity.credential, disabled: state.disabled }
        : null;
    },
    admitAgentNonce: ({ nonce }) => {
      if (nonces.has(nonce)) return false;
      nonces.add(nonce);
      return true;
    },
    readIssuer: () => identity.issuer,
    initializeRegistry: () => {},
    registrySnapshot: () => ({ defaultTtlMinutes: 15, links: [], agents: [] }),
    setDefaultTtl: () => {},
    issueLink: () => null,
    revokeLink: () => false,
    setAgentDisabled: (_id, disabled) => {
      state.disabled = disabled;
      return true;
    },
    canEnroll: () => false,
    consumeLink: () => "denied",
  };
  const store: RegistryStore = {
    transaction<T>(
      callback: (tx: RegistryTransaction) => T,
      ..._sync: T extends PromiseLike<unknown> ? [never] : []
    ): T {
      const before = new Set(nonces);
      const disabled = state.disabled;
      const result = callback(tx);
      if (state.failCommit) {
        state.disabled = disabled;
        nonces.clear();
        for (const nonce of before) nonces.add(nonce);
        throw new Error("Commit failed");
      }
      state.afterCommit?.();
      return result;
    },
    close: () => {},
  };
  return { store, tx, nonces, state };
}

export function upgradeStatus(
  port: number,
  headers: IncomingHttpHeaders,
  path = "/api/agent/tunnel",
): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ hostname: "127.0.0.1", port, path, headers }, (response) => {
      response.resume();
      response.once("end", () => resolve(response.statusCode ?? 0));
    });
    request.setTimeout(6000, () => request.destroy(new Error("Upgrade deadline")));
    request.once("upgrade", (response, socket) => {
      socket.destroy();
      resolve(response.statusCode ?? 0);
    });
    request.once("error", reject);
    request.end();
  });
}
