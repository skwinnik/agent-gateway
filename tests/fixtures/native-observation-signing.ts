import { createHash, randomBytes, sign, X509Certificate } from "node:crypto";

export type NativeIdentity = { privateKeyPem: string; certificatePem: string; agentId: string };
// RFC 9421 fixture implementation, independent of both production signing paths
// and http-message-sig. Synthetic enrollment credentials never leave loopback.
export function nativeObservationHeaders(identity: NativeIdentity): [string, string][] {
  const created = Math.floor(Date.now() / 1000);
  const fingerprint = createHash("sha256")
    .update(new X509Certificate(identity.certificatePem).raw)
    .digest("hex");
  const parameters = `("@method" "@authority" "@path");alg="ecdsa-p256-sha256";created=${created};expires=${created + 300};keyid="${fingerprint}";nonce="${randomBytes(32).toString("base64url")}"`;
  const base = `"@method": GET\n"@authority": agent.example.test\n"@path": /api/agent/tunnel\n"@signature-params": ${parameters}`;
  const signature = sign("sha256", Buffer.from(base), {
    key: identity.privateKeyPem,
    dsaEncoding: "ieee-p1363",
  }).toString("base64");
  return [
    ["host", "agent.example.test"],
    ["signature-input", `agent=${parameters}`],
    ["signature", `agent=:${signature}:`],
  ];
}
