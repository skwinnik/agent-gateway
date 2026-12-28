import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  X509Certificate,
} from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { expect, test } from "vite-plus/test";
import { createSignature } from "http-message-sig";
import type { KeyObject } from "node:crypto";
import type { AgentHeader, AgentRequestKind } from "./agent-verification.ts";
import { verifyAgentRequest } from "./agent-verification.ts";

const authority = "agent.example.test";
const certificateFingerprint = (der: Uint8Array): string =>
  createHash("sha256").update(der).digest("hex");

async function signedRequest(input: {
  kind: AgentRequestKind;
  authority: string;
  privateKey: KeyObject;
  certificateDer: Uint8Array;
  nonce: string;
  created: number;
  expires: number;
  body?: Uint8Array;
}): Promise<readonly AgentHeader[]> {
  const fields: AgentHeader[] = [{ name: "host", value: input.authority }];
  if (input.kind === "event" && input.body !== undefined)
    fields.push({
      name: "content-digest",
      value: `sha-256=:${createHash("sha256").update(input.body).digest("base64")}:`,
    });
  const target = input.kind === "event" ? "/api/agent/events" : "/api/agent/tunnel";
  const proof = await createSignature(
    {
      kind: "request",
      method: input.kind === "event" ? "POST" : "GET",
      targetUri: `https://${input.authority}${target}`,
      requestTarget: target,
      fields,
    },
    {
      label: "agent",
      components:
        input.kind === "event"
          ? ["@method", "@authority", "@path", "content-digest"]
          : ["@method", "@authority", "@path"],
      parameters: {
        alg: "ecdsa-p256-sha256",
        created: input.created,
        expires: input.expires,
        keyid: certificateFingerprint(input.certificateDer),
        nonce: input.nonce,
      },
      signer: {
        algorithm: "ecdsa-p256-sha256",
        sign: (data) => sign("sha256", data, { key: input.privateKey, dsaEncoding: "ieee-p1363" }),
      },
    },
  );
  return [
    ...fields,
    { name: "signature-input", value: proof.signatureInput },
    { name: "signature", value: proof.signature },
  ];
}

function identity(): Readonly<{
  privateKey: KeyObject;
  publicKey: KeyObject;
  certificateDer: Uint8Array;
}> {
  const directory = mkdtempSync(join(tmpdir(), "agent-signatures-"));
  try {
    const key = join(directory, "key.pem");
    const certificate = join(directory, "certificate.pem");
    const generated = spawnSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-subj",
        "/CN=Synthetic Agent",
        "-days",
        "1",
        "-keyout",
        key,
        "-out",
        certificate,
      ],
      { timeout: 5000, stdio: "ignore" },
    );
    if (generated.status !== 0) throw new Error("Synthetic certificate fixture failed");
    const privateKey = createPrivateKey(readFileSync(key));
    const parsedCertificate = new X509Certificate(readFileSync(certificate));
    return {
      privateKey,
      publicKey: parsedCertificate.publicKey,
      certificateDer: parsedCertificate.raw,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function request(kind: AgentRequestKind, headers: readonly AgentHeader[], body?: Uint8Array) {
  return {
    kind,
    method: kind === "event" ? "POST" : "GET",
    target: kind === "event" ? "/api/agent/events" : "/api/agent/tunnel",
    authority,
    headers,
    body,
    now: 1_800_000_000,
  } as const;
}

function replace(
  headers: readonly AgentHeader[],
  name: string,
  value: string,
): readonly AgentHeader[] {
  return headers.map((header) => (header.name === name ? { ...header, value } : header));
}

test("Node 24 P-256 upgrade proof verifies through proxy-preserved authority", async () => {
  const { privateKey, publicKey, certificateDer } = identity();
  const nonce = randomBytes(32).toString("base64url");
  const headers = await signedRequest({
    kind: "upgrade",
    authority,
    privateKey,
    certificateDer,
    nonce,
    created: 1_800_000_000,
    expires: 1_800_000_300,
  });
  const resolvePublicKey = (keyid: string) =>
    keyid === certificateFingerprint(certificateDer) ? publicKey : undefined;
  const original = request("upgrade", headers);
  expect(await verifyAgentRequest({ ...original, resolvePublicKey })).toEqual({
    keyid: certificateFingerprint(certificateDer),
    nonce,
    created: 1_800_000_000,
    expires: 1_800_000_300,
  });
  expect(
    await verifyAgentRequest({ ...original, authority: "internal.local", resolvePublicKey }),
  ).toBeNull();
  expect(
    await verifyAgentRequest({
      ...original,
      authority: "internal.local",
      headers: replace(headers, "host", "internal.local"),
      resolvePublicKey,
    }),
  ).toBeNull();
  expect(
    await verifyAgentRequest({
      ...original,
      headers: replace(headers, "host", "internal.local"),
      resolvePublicKey,
    }),
  ).toBeNull();
  expect(
    await verifyAgentRequest({
      ...original,
      headers: [...headers, { name: "Host", value: authority }],
      resolvePublicKey,
    }),
  ).toBeNull();
  expect(
    await verifyAgentRequest({ ...original, target: "/api/agent/tunnel?x=1", resolvePublicKey }),
  ).toBeNull();
  expect(await verifyAgentRequest({ ...original, method: "POST", resolvePublicKey })).toBeNull();
  expect(
    await verifyAgentRequest({ ...original, now: 1_800_000_301, resolvePublicKey }),
  ).toBeNull();
  expect(
    await verifyAgentRequest({
      ...original,
      headers: [...headers, { name: "Signature", value: "x" }],
      resolvePublicKey,
    }),
  ).toBeNull();
});

test("signed event digest is bound to the exact received bytes", async () => {
  const { privateKey, publicKey, certificateDer } = identity();
  const body = Buffer.from("synthetic event bytes");
  const headers = await signedRequest({
    kind: "event",
    authority,
    privateKey,
    certificateDer,
    nonce: randomBytes(32).toString("base64url"),
    created: 1_800_000_000,
    expires: 1_800_000_300,
    body,
  });
  const resolvePublicKey = () => publicKey;
  const original = request("event", headers, body);
  expect(await verifyAgentRequest({ ...original, resolvePublicKey })).not.toBeNull();
  expect(await verifyAgentRequest({ ...original, body: undefined, resolvePublicKey })).toBeNull();
  expect(
    await verifyAgentRequest({
      ...original,
      body: Buffer.from("altered event bytes"),
      resolvePublicKey,
    }),
  ).toBeNull();
  expect(
    await verifyAgentRequest({
      ...original,
      headers: replace(
        headers,
        "content-digest",
        `sha-256=:${createHash("sha256").update("altered event bytes").digest("base64")}:`,
      ),
      body: Buffer.from("altered event bytes"),
      resolvePublicKey,
    }),
  ).toBeNull();
  expect(
    await verifyAgentRequest({
      ...original,
      headers: replace(headers, "content-digest", "sha-256=:AAAA:"),
      resolvePublicKey,
    }),
  ).toBeNull();
  expect(
    await verifyAgentRequest({
      ...original,
      headers: [...headers, { name: "Content-Digest", value: "x" }],
      resolvePublicKey,
    }),
  ).toBeNull();
  expect(
    await verifyAgentRequest({
      ...original,
      headers: headers.filter((header) => header.name !== "content-digest"),
      resolvePublicKey,
    }),
  ).toBeNull();
});

test("valid P-256 signatures with missing or unsupported profile components are denied", async () => {
  const { privateKey, publicKey, certificateDer } = identity();
  const keyid = createHash("sha256").update(certificateDer).digest("hex");
  const nonce = randomBytes(32).toString("base64url");
  const fields: AgentHeader[] = [{ name: "host", value: authority }];
  const signWith = async (components: readonly string[], label = "agent") => {
    const proof = await createSignature(
      {
        kind: "request",
        method: "GET",
        targetUri: `https://${authority}/api/agent/tunnel`,
        fields,
      },
      {
        label,
        components,
        parameters: {
          alg: "ecdsa-p256-sha256",
          keyid,
          nonce,
          created: 1_800_000_000,
          expires: 1_800_000_300,
        },
        signer: {
          algorithm: "ecdsa-p256-sha256",
          sign: (data) => sign("sha256", data, { key: privateKey, dsaEncoding: "ieee-p1363" }),
        },
      },
    );
    return [
      ...fields,
      { name: "signature-input", value: proof.signatureInput },
      { name: "signature", value: proof.signature },
    ];
  };
  const resolvePublicKey = () => publicKey;
  for (const components of [
    ["@method", "@path"],
    ["@method", "@authority", "@path", "@scheme"],
    ["@authority", "@method", "@path"],
  ]) {
    expect(
      await verifyAgentRequest({
        ...request("upgrade", await signWith(components)),
        resolvePublicKey,
      }),
    ).toBeNull();
  }
  expect(
    await verifyAgentRequest({
      ...request("upgrade", await signWith(["@method", "@authority", "@path"], "other")),
      resolvePublicKey,
    }),
  ).toBeNull();
  expect(createPublicKey(privateKey).export({ type: "spki", format: "der" })).toEqual(
    publicKey.export({ type: "spki", format: "der" }),
  );
});

test("raw structured signature ambiguity and unsupported parameters are denied", async () => {
  const { privateKey, publicKey, certificateDer } = identity();
  const headers = await signedRequest({
    kind: "upgrade",
    authority,
    privateKey,
    certificateDer,
    nonce: randomBytes(32).toString("base64url"),
    created: 1_800_000_000,
    expires: 1_800_000_300,
  });
  const signature = headers.find((field) => field.name === "signature")?.value;
  const signatureInput = headers.find((field) => field.name === "signature-input")?.value;
  if (!signature || !signatureInput) throw new Error("Missing generated proof");
  const resolvePublicKey = () => publicKey;
  for (const [name, value] of [
    ["signature", `${signature},${signature}`],
    ["signature-input", `${signatureInput},${signatureInput}`],
    ["signature-input", `${signatureInput};created=1800000000`],
    ["signature-input", `${signatureInput};alg`],
    ["signature-input", `${signatureInput};foo=1`],
    ["signature", `${signature};foo=1`],
  ] as const) {
    expect(
      await verifyAgentRequest({
        ...request("upgrade", replace(headers, name, value)),
        resolvePublicKey,
      }),
    ).toBeNull();
  }
});

test("authority and clock profile reject ports, IPs, stale and future proofs", async () => {
  const { privateKey, publicKey, certificateDer } = identity();
  const signed = {
    kind: "upgrade" as const,
    authority,
    privateKey,
    certificateDer,
    nonce: randomBytes(32).toString("base64url"),
    created: 1_800_000_000,
    expires: 1_800_000_300,
  };
  const headers = await signedRequest(signed);
  for (const invalid of [
    "agent.example.test:443",
    "127.0.0.1",
    "[::1]",
    "Agent.example.test",
    "agent.example.test.",
  ]) {
    expect(
      await verifyAgentRequest({
        ...request("upgrade", headers),
        authority: invalid,
        resolvePublicKey: () => publicKey,
      }),
    ).toBeNull();
  }
  for (const now of [1_799_999_969, 1_800_000_301, 1_800_000_601]) {
    expect(
      await verifyAgentRequest({
        ...request("upgrade", headers),
        now,
        resolvePublicKey: () => publicKey,
      }),
    ).toBeNull();
  }
});
