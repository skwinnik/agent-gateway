import { createHash, createPrivateKey, randomBytes, sign, X509Certificate } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const appRequire = createRequire(pathToFileURL(resolve("apps/agent-host/package.json")));
const signatureLibrary = await import(pathToFileURL(appRequire.resolve("http-message-sig")).href);
const origin = "https://agent.example.test";

export function proofNonce(signatureInput) {
  const found = /;nonce="([A-Za-z0-9_-]{43})"/.exec(signatureInput);
  if (!found) throw new Error("Missing synthetic proof nonce");
  return found[1];
}

export async function nativeSignedRequest({
  certificatePem,
  privateKeyPem,
  kind,
  body,
  created,
  nonce,
}) {
  const method = kind === "event" ? "POST" : "GET";
  const target = kind === "event" ? "/api/agent/events" : "/api/agent/tunnel";
  const bytes = kind === "event" ? Buffer.from(body ?? []) : undefined;
  const fields = [{ name: "host", value: "agent.example.test" }];
  if (bytes)
    fields.push({
      name: "content-digest",
      value: `sha-256=:${createHash("sha256").update(bytes).digest("base64")}:`,
    });
  const now = created ?? Math.floor(Date.now() / 1000);
  const leaf = new X509Certificate(certificatePem);
  const proof = await signatureLibrary.createSignature(
    {
      kind: "request",
      method,
      targetUri: `${origin}${target}`,
      requestTarget: target,
      fields,
    },
    {
      label: "agent",
      components:
        kind === "event"
          ? ["@method", "@authority", "@path", "content-digest"]
          : ["@method", "@authority", "@path"],
      parameters: {
        alg: "ecdsa-p256-sha256",
        created: now,
        expires: now + 300,
        keyid: createHash("sha256").update(leaf.raw).digest("hex"),
        nonce: nonce ?? randomBytes(32).toString("base64url"),
      },
      signer: {
        algorithm: "ecdsa-p256-sha256",
        sign: (data) =>
          sign("sha256", data, {
            key: createPrivateKey(privateKeyPem),
            dsaEncoding: "ieee-p1363",
          }),
      },
    },
  );
  const headers = [
    ...fields.map((field) => [field.name, field.value]),
    ["signature-input", proof.signatureInput],
    ["signature", proof.signature],
    ...(kind === "event"
      ? [["content-length", String(bytes.length)]]
      : [
          ["connection", "Upgrade"],
          ["upgrade", "websocket"],
          ["sec-websocket-version", "13"],
          ["sec-websocket-key", randomBytes(16).toString("base64")],
        ]),
  ];
  return { method, target, headers, body: bytes };
}

export function hostRequest(prepared) {
  return {
    method: prepared.method,
    target: prepared.target,
    // The raw HTTPS test adapter owns the handshake, just as ws owns it for WSS.
    // This also accepts preparers that return only signed and scoped proxy fields.
    headers:
      prepared.method === "GET" && prepared.target === "/api/agent/tunnel"
        ? [
            ...Object.entries(prepared.headers).filter(
              ([name]) =>
                !["connection", "upgrade", "sec-websocket-version", "sec-websocket-key"].includes(
                  name.toLowerCase(),
                ),
            ),
            ["connection", "Upgrade"],
            ["upgrade", "websocket"],
            ["sec-websocket-version", "13"],
            ["sec-websocket-key", randomBytes(16).toString("base64")],
          ]
        : Object.entries(prepared.headers),
    body: prepared.body,
  };
}
