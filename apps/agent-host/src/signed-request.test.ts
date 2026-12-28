import { createHash, X509Certificate } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { openStore } from "@agent-gateway/process-storage";
import { certificateFixture } from "./synthetic-certificate.test-fixture.ts";
import { parseProxyHeaderConfig } from "./proxy-headers.ts";
import { prepareSignedRequest } from "./signed-request.ts";

const origin = "https://enroll.example";
const secret = "synthetic-private-proxy-value";

async function savedIdentity(): Promise<{ stateDir: string; cleanup: () => void }> {
  const stateDir = mkdtempSync(join(tmpdir(), "signed-host-"));
  const fixture = await certificateFixture();
  const store = openStore({ role: "agent-host", stateDir, create: true });
  try {
    store.transaction((tx) =>
      tx.beginHostIdentity({ origin, privateKeyPem: fixture.privateKeyPem }),
    );
    const issuerFingerprint = createHash("sha256")
      .update(new X509Certificate(fixture.response.issuerCertificatePem).raw)
      .digest("hex");
    store.transaction((tx) =>
      tx.completeHostIdentity({
        origin,
        agentId: fixture.response.agentId,
        certificatePem: fixture.response.certificatePem,
        issuerCertificatePem: fixture.response.issuerCertificatePem,
        issuerFingerprint,
      }),
    );
  } finally {
    store.close();
  }
  return { stateDir, cleanup: () => rmSync(stateDir, { recursive: true, force: true }) };
}

function proxy(value = secret, selectedOrigin = origin) {
  return parseProxyHeaderConfig(
    JSON.stringify({
      gateway: { origin: selectedOrigin, httpHeaders: { "CF-Access-Client-Id": "${CLIENT_ID}" } },
    }),
    { CLIENT_ID: value },
  );
}

function proofNonce(signatureInput: string): string {
  const match = /;nonce="([A-Za-z0-9_-]{43})"/.exec(signatureInput);
  if (!match) throw new Error("Synthetic signature missing nonce");
  return match[1];
}

test("saved enrolled identity prepares exact signed upgrade and fresh reconnect proof", async () => {
  const saved = await savedIdentity();
  try {
    const input = {
      stateDir: saved.stateDir,
      kind: "upgrade" as const,
      requestUrl: `${origin}/api/agent/tunnel`,
      proxyConfig: proxy(),
    };
    const before = Math.floor(Date.now() / 1000);
    const first = await prepareSignedRequest(input);
    const second = await prepareSignedRequest(input);
    const after = Math.floor(Date.now() / 1000);
    expect(first).toMatchObject({
      kind: "upgrade",
      method: "GET",
      target: "/api/agent/tunnel",
      protocol: "https:",
      hostname: "enroll.example",
      port: 443,
      followRedirects: false,
      body: undefined,
    });
    expect(first.headers.host).toBe("enroll.example");
    expect(first.headers.connection).toBe("Upgrade");
    expect(first.headers.upgrade).toBe("websocket");
    expect(first.headers["sec-websocket-version"]).toBe("13");
    expect(first.headers["sec-websocket-key"]).not.toBe(second.headers["sec-websocket-key"]);
    expect(first.headers["CF-Access-Client-Id"]).toBe(secret);
    expect(proofNonce(first.headers["signature-input"])).not.toBe(
      proofNonce(second.headers["signature-input"]),
    );
    const times = /;created=(\d+);expires=(\d+)/.exec(first.headers["signature-input"]);
    expect(times).not.toBeNull();
    const created = Number(times?.[1]);
    expect(created).toBeGreaterThanOrEqual(before);
    expect(created).toBeLessThanOrEqual(after);
    expect(Number(times?.[2])).toBe(created + 300);
    expect(first.headers.signature).not.toBe(second.headers.signature);
    expect(
      JSON.stringify({ method: first.method, target: first.target, body: first.body }),
    ).not.toContain(secret);
    expect(Object.isFrozen(first.headers)).toBe(true);
  } finally {
    saved.cleanup();
  }
});

test("event retries retain copied bytes and digest while changing nonce", async () => {
  const saved = await savedIdentity();
  try {
    const bytes = Uint8Array.from([0, 1, 2, 255]);
    const input = {
      stateDir: saved.stateDir,
      kind: "event" as const,
      requestUrl: `${origin}/api/agent/events`,
      body: bytes,
      proxyConfig: proxy(),
    };
    const first = await prepareSignedRequest(input);
    bytes[0] = 9;
    const firstRead = first.body;
    expect(firstRead).toEqual(Uint8Array.from([0, 1, 2, 255]));
    if (!firstRead) throw new Error("Synthetic body unavailable");
    firstRead[1] = 9;
    expect(first.body).toEqual(Uint8Array.from([0, 1, 2, 255]));
    const retry = await prepareSignedRequest({ ...input, body: first.body });
    expect(retry).toMatchObject({
      method: "POST",
      target: "/api/agent/events",
      protocol: "https:",
    });
    expect(retry.headers["content-length"]).toBe("4");
    expect(first.headers["content-digest"]).toBe(retry.headers["content-digest"]);
    expect(first.headers["content-digest"]).toBe(
      `sha-256=:${createHash("sha256")
        .update(first.body ?? [])
        .digest("base64")}:`,
    );
    expect(proofNonce(first.headers["signature-input"])).not.toBe(
      proofNonce(retry.headers["signature-input"]),
    );
    expect(retry.body).toEqual(first.body);
  } finally {
    saved.cleanup();
  }
});

test("local preparation rejects mismatched origins, redirects, absent enrollment and size overages without secrets", async () => {
  const saved = await savedIdentity();
  try {
    const base = {
      stateDir: saved.stateDir,
      kind: "event" as const,
      body: Uint8Array.of(1),
      proxyConfig: proxy(),
    };
    for (const requestUrl of [
      "https://other.example/api/agent/events",
      "http://enroll.example/api/agent/events",
      "https://enroll.example:444/api/agent/events",
      "https://user@enroll.example/api/agent/events",
      `${origin}/api/agent/events?next=1`,
      `${origin}/api/agent/events?`,
      `${origin}/api/agent/events#fragment`,
      `${origin}/api/agent/events#`,
      `${origin}/api/agent/./events`,
      `${origin}/api/other/../agent/events`,
      `https://enroll.example:443/api/agent/events`,
      ` ${origin}/api/agent/events`,
      `${origin}/api/agent/events `,
      `${origin}/api/agent/tunnel`,
    ]) {
      await expect(prepareSignedRequest({ ...base, requestUrl })).rejects.toThrow(
        "Signed agent request unavailable",
      );
    }
    await expect(
      prepareSignedRequest({
        ...base,
        requestUrl: `${origin}/api/agent/events`,
        proxyConfig: proxy(secret, "https://other.example"),
      }),
    ).rejects.toThrow("Signed agent request unavailable");
    await expect(
      prepareSignedRequest({
        ...base,
        requestUrl: `${origin}/api/agent/events`,
        proxyConfig: { origin, httpHeaders: { "sIgNaTuRe-InPuT": secret } },
      }),
    ).rejects.toThrow("Signed agent request unavailable");
    await expect(
      prepareSignedRequest({
        ...base,
        requestUrl: `${origin}/api/agent/events`,
        body: new Uint8Array(65_537),
      }),
    ).rejects.toThrow("Signed agent request unavailable");
    const manyHeaders = parseProxyHeaderConfig(
      JSON.stringify({
        gateway: {
          origin,
          httpHeaders: Object.fromEntries(
            Array.from({ length: 10 }, (_, i) => [`X-Proxy-${i}`, `\u0024{S${i}}`]),
          ),
        },
      }),
      Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`S${i}`, "x".repeat(1024)])),
    );
    await expect(
      prepareSignedRequest({
        ...base,
        requestUrl: `${origin}/api/agent/events`,
        proxyConfig: manyHeaders,
      }),
    ).rejects.toThrow("Signed agent request unavailable");
    await expect(
      prepareSignedRequest({
        ...base,
        requestUrl: `${origin}/api/agent/events`,
        stateDir: join(saved.stateDir, "missing"),
      }),
    ).rejects.toThrow("Signed agent request unavailable");
    await expect(
      prepareSignedRequest({
        ...base,
        requestUrl: `${origin}/api/agent/events`,
        proxyConfig: proxy(),
      }),
    ).resolves.toBeDefined();
    expect(() =>
      parseProxyHeaderConfig(
        JSON.stringify({
          gateway: { origin, httpHeaders: { "CF-Access-Client-Id": "${MISSING}" } },
        }),
        {},
      ),
    ).toThrow("Invalid Agent Host header configuration");
  } finally {
    saved.cleanup();
  }
});

test("preparation snapshots kind, target, and proxy headers before verification", async () => {
  const saved = await savedIdentity();
  try {
    const config = {
      origin,
      httpHeaders: { "CF-Access-Client-Id": secret },
    };
    const input = {
      stateDir: saved.stateDir,
      kind: "event" as "event" | "upgrade",
      requestUrl: `${origin}/api/agent/events`,
      body: Uint8Array.of(1),
      proxyConfig: config,
    };
    const pending = prepareSignedRequest(input);
    input.kind = "upgrade";
    input.requestUrl = `${origin}/api/agent/tunnel`;
    config.origin = "https://other.example";
    config.httpHeaders["CF-Access-Client-Id"] = "changed-proxy-value";
    const prepared = await pending;
    expect(prepared.kind).toBe("event");
    expect(prepared.method).toBe("POST");
    expect(prepared.target).toBe("/api/agent/events");
    expect(prepared.headers["CF-Access-Client-Id"]).toBe(secret);
    expect(prepared.headers["content-length"]).toBe("1");
    expect(prepared.body).toEqual(Uint8Array.of(1));
  } finally {
    saved.cleanup();
  }
});
