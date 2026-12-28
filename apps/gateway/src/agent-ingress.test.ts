import { createHash, createPrivateKey, randomBytes, sign, X509Certificate } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, test } from "vite-plus/test";
import { CertificationRequest } from "pkijs";
import { Certificate, ExtKeyUsage } from "pkijs";
import * as asn1js from "asn1js";
import { createSignature } from "http-message-sig";
import { createAgentIngress } from "./agent-ingress.ts";
import { createIssuer, prepareEnrollment, validateAgentCredential } from "./enrollment-crypto.ts";
import type { RegistryStore, RegistryTransaction } from "./registry-store.ts";

test("stored agent credential binds issuer, purpose, validity, ID, fingerprint and SPKI", async () => {
  const issuer = await createIssuer();
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const csr = new CertificationRequest();
  await csr.subjectPublicKeyInfo.importKey(keys.publicKey);
  await csr.sign(keys.privateKey, "SHA-256");
  const der = Buffer.from(csr.toSchema(true).toBER());
  const csrPem = `-----BEGIN CERTIFICATE REQUEST-----\n${der
    .toString("base64")
    .match(/.{1,64}/g)
    ?.join("\n")}\n-----END CERTIFICATE REQUEST-----\n`;
  const result = await prepareEnrollment({
    issuer,
    csrPem,
    token: Buffer.alloc(32, 1).toString("base64url"),
    now: Date.now(),
  });
  const fingerprint = createHash("sha256")
    .update(new X509Certificate(result.certificatePem).raw)
    .digest("hex");
  const valid = { ...result, fingerprint, now: Date.now() };
  expect((await validateAgentCredential(valid)).asymmetricKeyType).toBe("ec");
  await expect(
    validateAgentCredential({ ...valid, agentId: "00000000-0000-4000-8000-000000000000" }),
  ).rejects.toThrow();
  await expect(validateAgentCredential({ ...valid, spkiSha256: "0".repeat(64) })).rejects.toThrow();
  await expect(
    validateAgentCredential({ ...valid, fingerprint: "0".repeat(64) }),
  ).rejects.toThrow();
  await expect(validateAgentCredential({ ...valid, now: result.expiresAt + 1 })).rejects.toThrow();
  await expect(validateAgentCredential({ ...valid, now: Date.now() - 120000 })).rejects.toThrow();
  const secondIssuer = await createIssuer();
  await expect(
    validateAgentCredential({ ...valid, issuerCertificatePem: secondIssuer.issuerCertificatePem }),
  ).rejects.toThrow();
  const leaf = new Certificate({
    schema: asn1js.fromBER(new X509Certificate(result.certificatePem).raw).result,
  });
  const purpose = leaf.extensions?.find((item) => item.extnID === "2.5.29.37");
  if (!purpose) throw new Error("Missing test purpose");
  purpose.extnValue = new asn1js.OctetString({
    valueHex: new ExtKeyUsage({ keyPurposes: ["1.3.6.1.5.5.7.3.1"] }).toSchema().toBER(),
  });
  const issuerPrivate = createPrivateKey(issuer.privateKeyPem);
  const issuerKey = await crypto.subtle.importKey(
    "pkcs8",
    issuerPrivate.export({ format: "der", type: "pkcs8" }),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  await leaf.sign(issuerKey, "SHA-256");
  const wrongDer = Buffer.from(leaf.toSchema(true).toBER());
  const wrongPem = `-----BEGIN CERTIFICATE-----\n${wrongDer
    .toString("base64")
    .match(/.{1,64}/g)
    ?.join("\n")}\n-----END CERTIFICATE-----\n`;
  await expect(
    validateAgentCredential({
      ...valid,
      certificatePem: wrongPem,
      fingerprint: createHash("sha256").update(wrongDer).digest("hex"),
    }),
  ).rejects.toThrow();
});

test("raw agent POST boundary rejects wrong authority, oversized bytes and invalid proof without nonce writes", async () => {
  let admissions = 0;
  const store: RegistryStore = {
    transaction<T>(
      callback: (tx: RegistryTransaction) => T,
      ..._sync: T extends PromiseLike<unknown> ? [never] : []
    ): T {
      return callback({
        readAgentCredential: () => null,
        admitAgentNonce: () => {
          admissions++;
          return true;
        },
        readIssuer: () => null,
        initializeRegistry: () => {},
        registrySnapshot: () => ({ defaultTtlMinutes: 15, links: [], agents: [] }),
        setDefaultTtl: () => {},
        issueLink: () => null,
        revokeLink: () => false,
        setAgentDisabled: () => false,
        canEnroll: () => false,
        consumeLink: () => "denied",
      });
    },
    close: () => {},
  };
  const ingress = createAgentIngress({
    authority: "agent.example.test",
    issuerCertificatePem: "",
    store,
    stopping: () => false,
  });
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void ingress.post(request, response, new AbortController().signal);
  });
  server.on("upgrade", (request, socket, head) =>
    ingress.upgrade(request, socket, head, new AbortController().signal),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const port = address.port;
  const post = (host: string, body: Buffer, path = "/api/agent/events") =>
    new Promise<number>((resolve, reject) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path,
          headers: { Host: host, "Content-Length": body.length },
        },
        (response) => {
          response.resume();
          response.once("end", () => resolve(response.statusCode ?? 0));
        },
      );
      request.once("error", reject);
      request.end(body);
    });
  try {
    expect(await post("wrong.example.test", Buffer.alloc(0))).toBe(404);
    expect(await post("agent.example.test", Buffer.from("{}"))).toBe(403);
    expect(await post("agent.example.test", Buffer.alloc(65537))).toBe(403);
    const largeHeaders = await new Promise<number>((resolve, reject) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path: "/api/agent/events",
          headers: {
            Host: "agent.example.test",
            "X-Padding": "x".repeat(9000),
            "Content-Length": "0",
          },
        },
        (response) => {
          response.resume();
          response.once("end", () => resolve(response.statusCode ?? 0));
        },
      );
      request.once("error", reject);
      request.end();
    });
    expect(largeHeaders).toBe(403);
    expect(await post("agent.example.test", Buffer.alloc(0), "/api/agent/events?x")).toBe(404);
    expect(admissions).toBe(0);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("signed event admits one nonce, respects disable and re-enable, and fails closed on storage error", async () => {
  const issuer = await createIssuer();
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const csr = new CertificationRequest();
  await csr.subjectPublicKeyInfo.importKey(keys.publicKey);
  await csr.sign(keys.privateKey, "SHA-256");
  const der = Buffer.from(csr.toSchema(true).toBER());
  const csrPem = `-----BEGIN CERTIFICATE REQUEST-----\n${der
    .toString("base64")
    .match(/.{1,64}/g)
    ?.join("\n")}\n-----END CERTIFICATE REQUEST-----\n`;
  const enrolled = await prepareEnrollment({
    issuer,
    csrPem,
    token: Buffer.alloc(32, 2).toString("base64url"),
    now: Date.now(),
  });
  const fingerprint = createHash("sha256")
    .update(new X509Certificate(enrolled.certificatePem).raw)
    .digest("hex");
  const privateKey = createPrivateKey({
    key: Buffer.from(await crypto.subtle.exportKey("pkcs8", keys.privateKey)),
    format: "der",
    type: "pkcs8",
  });
  let disabled = false;
  let fail = false;
  let wrongId = false;
  let admissions = 0;
  const seen = new Set<string>();
  const store: RegistryStore = {
    transaction<T>(
      callback: (tx: RegistryTransaction) => T,
      ..._sync: T extends PromiseLike<unknown> ? [never] : []
    ): T {
      if (fail) throw new Error("Unavailable");
      return callback({
        readAgentCredential: (keyid) =>
          keyid === fingerprint
            ? {
                agentId: wrongId ? "00000000-0000-4000-8000-000000000000" : enrolled.agentId,
                certificatePem: enrolled.certificatePem,
                spkiSha256: enrolled.spkiSha256,
                disabled,
              }
            : null,
        admitAgentNonce: ({ nonce }) => {
          admissions++;
          if (seen.has(nonce)) return false;
          seen.add(nonce);
          return true;
        },
        readIssuer: () => issuer,
        initializeRegistry: () => {},
        registrySnapshot: () => ({ defaultTtlMinutes: 15, links: [], agents: [] }),
        setDefaultTtl: () => {},
        issueLink: () => null,
        revokeLink: () => false,
        setAgentDisabled: () => false,
        canEnroll: () => false,
        consumeLink: () => "denied",
      });
    },
    close: () => {},
  };
  const ingress = createAgentIngress({
    authority: "agent.example.test",
    issuerCertificatePem: issuer.issuerCertificatePem,
    store,
    stopping: () => false,
  });
  const server = createServer((request, response) => {
    void ingress.post(request, response, new AbortController().signal);
  });
  server.on("upgrade", (request, socket, head) =>
    ingress.upgrade(request, socket, head, new AbortController().signal),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const body = Buffer.from("event bytes");
  const digest = `sha-256=:${createHash("sha256").update(body).digest("base64")}:`;
  const signed = async (nonce: string) => {
    const now = Math.floor(Date.now() / 1000);
    const fields = await createSignature(
      {
        kind: "request",
        method: "POST",
        targetUri: "https://agent.example.test/api/agent/events",
        requestTarget: "/api/agent/events",
        fields: [
          { name: "host", value: "agent.example.test" },
          { name: "content-digest", value: digest },
        ],
      },
      {
        label: "agent",
        components: ["@method", "@authority", "@path", "content-digest"],
        parameters: {
          alg: "ecdsa-p256-sha256",
          keyid: fingerprint,
          created: now,
          expires: now + 60,
          nonce,
        },
        signer: {
          algorithm: "ecdsa-p256-sha256",
          sign: (data) => sign("sha256", data, { key: privateKey, dsaEncoding: "ieee-p1363" }),
        },
      },
    );
    return fields;
  };
  const post = (fields: Awaited<ReturnType<typeof signed>>, bytes = body) =>
    new Promise<number>((resolve, reject) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port: address.port,
          method: "POST",
          path: "/api/agent/events",
          headers: {
            Host: "agent.example.test",
            "Content-Digest": digest,
            Signature: fields.signature,
            "Signature-Input": fields.signatureInput,
            "Content-Length": bytes.length,
          },
        },
        (response) => {
          response.resume();
          response.once("end", () => resolve(response.statusCode ?? 0));
        },
      );
      request.once("error", reject);
      request.end(bytes);
    });
  const upgrade = async () => {
    const now = Math.floor(Date.now() / 1000);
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
        parameters: {
          alg: "ecdsa-p256-sha256",
          keyid: fingerprint,
          created: now,
          expires: now + 60,
          nonce: randomBytes(32).toString("base64url"),
        },
        signer: {
          algorithm: "ecdsa-p256-sha256",
          sign: (data) => sign("sha256", data, { key: privateKey, dsaEncoding: "ieee-p1363" }),
        },
      },
    );
    return new Promise<number>((resolve, reject) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port: address.port,
          method: "GET",
          path: "/api/agent/tunnel",
          headers: {
            Host: "agent.example.test",
            Connection: "Upgrade",
            Upgrade: "websocket",
            Signature: fields.signature,
            "Signature-Input": fields.signatureInput,
          },
        },
        (response) => {
          response.resume();
          response.once("end", () => resolve(response.statusCode ?? 0));
        },
      );
      request.once("upgrade", () => reject(new Error("Unexpected 101")));
      request.once("error", reject);
      request.end();
    });
  };
  try {
    const first = await signed(randomBytes(32).toString("base64url"));
    expect(await post(first)).toBe(501);
    expect(await upgrade()).toBe(403);
    expect(await post(first)).toBe(403);
    const tampered = await signed(randomBytes(32).toString("base64url"));
    expect(await post(tampered, Buffer.from("tampered"))).toBe(403);
    disabled = true;
    expect(await post(await signed(randomBytes(32).toString("base64url")))).toBe(403);
    disabled = false;
    wrongId = true;
    expect(await post(await signed(randomBytes(32).toString("base64url")))).toBe(403);
    wrongId = false;
    expect(await post(await signed(randomBytes(32).toString("base64url")))).toBe(501);
    fail = true;
    expect(await post(await signed(randomBytes(32).toString("base64url")))).toBe(403);
    expect(admissions).toBe(4);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("64 stalled event verifications cap admission and expire within one deadline", async () => {
  const store: RegistryStore = {
    transaction<T>(
      _callback: (tx: RegistryTransaction) => T,
      ..._sync: T extends PromiseLike<unknown> ? [never] : []
    ): T {
      throw new Error("Unexpected storage access");
    },
    close: () => {},
  };
  const ingress = createAgentIngress({
    authority: "agent.example.test",
    issuerCertificatePem: "",
    store,
    stopping: () => false,
  });
  const server = createServer((request, response) => {
    void ingress.post(request, response, new AbortController().signal);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const held = Array.from({ length: 64 }, () => {
    const request = httpRequest({
      host: "127.0.0.1",
      port: address.port,
      method: "POST",
      path: "/api/agent/events",
      headers: {
        Host: "agent.example.test",
        "Content-Length": "1000",
      },
    });
    request.on("error", () => {});
    request.on("response", (response) => response.resume());
    request.write("{");
    return request;
  });
  const started = Date.now();
  try {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const limited = await new Promise<number>((resolve, reject) => {
      const request = httpRequest(
        {
          host: "127.0.0.1",
          port: address.port,
          method: "POST",
          path: "/api/agent/events",
          headers: {
            Host: "agent.example.test",
            "Content-Length": "1000",
          },
        },
        (response) => {
          response.resume();
          response.once("end", () => resolve(response.statusCode ?? 0));
        },
      );
      request.once("error", reject);
      request.write("{");
    });
    expect(limited).toBe(403);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Stalled request exceeded deadline")), 6500);
      held[0]?.once("error", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    expect(Date.now() - started).toBeLessThan(6500);
  } finally {
    held.forEach((request) => request.destroy());
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 10000);
