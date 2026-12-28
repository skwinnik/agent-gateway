import { expect, test } from "vite-plus/test";
import { parseEnrollmentLink, registrationRequest } from "./enrollment-client.ts";
import { createHostKeyAndCsr, csrFromPrivateKey, pemDecode } from "./host-identity.ts";
import { verifyEnrollment } from "./enrollment-client.ts";
import { createServer } from "node:https";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { LookupFunction } from "node:net";
import { certificateFixture } from "./synthetic-certificate.test-fixture.ts";
import * as asn1js from "asn1js";
import { CertificationRequest } from "pkijs";
import { parseProxyHeaderConfig } from "./proxy-headers.ts";
import type { ProxyHeaderConfig } from "./proxy-headers.ts";

test("enrollment links require one canonical HTTPS DNS origin and one fragment token", () => {
  const token = "A".repeat(43);
  expect(parseEnrollmentLink(`https://enroll.example/connect#${token}`)).toEqual({
    origin: "https://enroll.example",
    token,
  });
  for (const link of [
    `http://enroll.example/connect#${token}`,
    `https://enroll.example:443/connect#${token}`,
    `https://enroll.example/connect?x=1#${token}`,
    `https://enroll.example/other#${token}`,
    `https://127.0.0.1/connect#${token}`,
    `https://enroll.example/connect#${token}#extra`,
    `https://enroll.example/connect#short`,
    `https://user@enroll.example/connect#${token}`,
  ])
    expect(() => parseEnrollmentLink(link)).toThrow();
});

test("enrollment links accept canonical single-label and numeric-final-label DNS origins", () => {
  const token = "A".repeat(43);
  const longestHost = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;
  for (const origin of ["https://agent.1test", "https://agent", `https://${longestHost}`]) {
    expect(parseEnrollmentLink(`${origin}/connect#${token}`)).toEqual({ origin, token });
  }
});

test("enrollment links reject noncanonical DNS, IP literals, and extra URL components", () => {
  const token = "A".repeat(43);
  for (const origin of [
    `https://${"a".repeat(64)}.example`,
    `https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(62)}`,
    "https://bad-.example",
    "https://agent.",
    "https://Agent",
    "https://127.0.0.1",
    "https://0x7f000001",
    "https://2130706433",
    "https://[::1]",
    "https://agent:443",
    "https://agent/",
    "https://user@agent",
    "https://agent?x=1",
    "https://agent#fragment",
    "https://agent\n",
  ]) {
    expect(() => parseEnrollmentLink(`${origin}/connect#${token}`)).toThrow();
  }
});

test("host creates a P-256 CSR with an empty subject and no attributes", async () => {
  const created = await createHostKeyAndCsr();
  expect(created.privateKeyPem).toMatch(/^-----BEGIN PRIVATE KEY-----\n/);
  expect(created.csrPem).toMatch(/^-----BEGIN CERTIFICATE REQUEST-----\n/);
  expect(created.csrPem).not.toContain("PRIVATE KEY");
  const parsed = asn1js.fromBER(pemDecode("CERTIFICATE REQUEST", created.csrPem, 6_000));
  const csr = new CertificationRequest({ schema: parsed.result });
  expect(csr.version).toBe(0);
  expect(csr.subject.typesAndValues).toEqual([]);
  expect(csr.attributes ?? []).toEqual([]);
  expect(csr.signatureAlgorithm.algorithmId).toBe("1.2.840.10045.4.3.2");
  expect(await csr.verify()).toBe(true);
  const retried = new CertificationRequest({
    schema: asn1js.fromBER(
      pemDecode("CERTIFICATE REQUEST", await csrFromPrivateKey(created.privateKeyPem), 6_000),
    ).result,
  });
  expect(await retried.verify()).toBe(true);
  expect(Buffer.from(retried.subjectPublicKeyInfo.toSchema().toBER(false))).toEqual(
    Buffer.from(csr.subjectPublicKeyInfo.toSchema().toBER(false)),
  );
});

test("verified enrollment binds the assigned ID and host key to a constrained issuer", async () => {
  const fixture = await certificateFixture();
  const verified = await verifyEnrollment(fixture.response, fixture.privateKeyPem);
  expect(verified.agentId).toBe(fixture.response.agentId);
  expect(verified.issuerFingerprint).toMatch(/^[a-f0-9]{64}$/);
  await expect(
    verifyEnrollment({ ...fixture.response, agentId: crypto.randomUUID() }, fixture.privateKeyPem),
  ).rejects.toThrow();
  await expect(
    verifyEnrollment(fixture.response, (await createHostKeyAndCsr()).privateKeyPem),
  ).rejects.toThrow();
  await expect(
    verifyEnrollment(fixture.response, fixture.privateKeyPem, Date.now() + 2 * 86_400_000),
  ).rejects.toThrow();
  const other = await certificateFixture();
  await expect(
    verifyEnrollment(
      { ...fixture.response, issuerCertificatePem: other.response.issuerCertificatePem },
      fixture.privateKeyPem,
    ),
  ).rejects.toThrow();
  const wrongSan = await certificateFixture(undefined, { sanId: crypto.randomUUID() });
  await expect(verifyEnrollment(wrongSan.response, wrongSan.privateKeyPem)).rejects.toThrow();
  const wrongPurpose = await certificateFixture(undefined, { eku: "1.3.6.1.5.5.7.3.1" });
  await expect(
    verifyEnrollment(wrongPurpose.response, wrongPurpose.privateKeyPem),
  ).rejects.toThrow();
  const wrongIssuer = await certificateFixture(undefined, { issuerCa: false });
  await expect(verifyEnrollment(wrongIssuer.response, wrongIssuer.privateKeyPem)).rejects.toThrow();
});

async function withTlsFixture(
  hostname: string,
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  run: (port: number, ca: string, caFile: string) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "tls-"));
  chmodSync(dir, 0o700);
  const keyFile = join(dir, "server.key");
  const certFile = join(dir, "server.crt");
  const generated = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-keyout",
      keyFile,
      "-out",
      certFile,
      "-subj",
      `/CN=${hostname}`,
      "-addext",
      `subjectAltName=DNS:${hostname}`,
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-days",
      "1",
    ],
    { timeout: 5000, stdio: "ignore" },
  );
  if (generated.status !== 0) throw new Error("Synthetic TLS fixture unavailable");
  const cert = readFileSync(certFile, "utf8");
  const server = createServer({ key: readFileSync(keyFile), cert }, handler);
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Synthetic TLS fixture unavailable");
    await run(address.port, cert, certFile);
  } finally {
    server.closeAllConnections();
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
}

const loopbackLookup: LookupFunction = (_hostname, options, callback) => {
  if (options.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
  else callback(null, "127.0.0.1", 4);
};

test("registration rejects a directly supplied protected Host before connecting", async () => {
  const link = parseEnrollmentLink(
    `https://enroll.example/connect#${Buffer.alloc(32, 4).toString("base64url")}`,
  );
  const config: ProxyHeaderConfig = {
    origin: link.origin,
    httpHeaders: { Host: "other.example" },
  };
  let requests = 0;
  await withTlsFixture(
    "enroll.example",
    (_request, response) => {
      requests++;
      response.end();
    },
    async (port, ca) => {
      await expect(
        registrationRequest(link, "synthetic-csr", port, loopbackLookup, ca, config),
      ).rejects.toThrowError("Invalid Agent Host header configuration");
    },
  );
  expect(requests).toBe(0);
});

test("registration rejects a directly supplied alternate port origin before connecting", async () => {
  const link = parseEnrollmentLink(
    `https://enroll.example/connect#${Buffer.alloc(32, 5).toString("base64url")}`,
  );
  const config: ProxyHeaderConfig = {
    origin: "https://enroll.example:8443",
    httpHeaders: { "CF-Access-Client-Id": "synthetic-proxy-value" },
  };
  let requests = 0;
  await withTlsFixture(
    "enroll.example",
    (_request, response) => {
      requests++;
      response.end();
    },
    async (port, ca) => {
      await expect(
        registrationRequest(link, "synthetic-csr", port, loopbackLookup, ca, config),
      ).rejects.toThrowError("Invalid Agent Host header configuration");
    },
  );
  expect(requests).toBe(0);
});

test("proxy headers reach each TLS registration attempt without entering the payload or redirects", async () => {
  const fixture = await certificateFixture();
  const hostKey = await createHostKeyAndCsr();
  const link = parseEnrollmentLink(
    `https://enroll.example/connect#${Buffer.alloc(32, 9).toString("base64url")}`,
  );
  const secret = "synthetic-private-proxy-value";
  const proxy = parseProxyHeaderConfig(
    JSON.stringify({
      gateway: {
        origin: link.origin,
        httpHeaders: { "CF-Access-Client-Secret": "${PROXY_SECRET}" },
      },
    }),
    { PROXY_SECRET: secret },
  );
  const seen: Array<{ host: string | undefined; header: string | undefined; body: string }> = [];
  let redirect = false;
  await withTlsFixture(
    "enroll.example",
    (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const header = request.headers["cf-access-client-secret"];
        seen.push({
          host: request.headers.host,
          header: typeof header === "string" ? header : undefined,
          body: Buffer.concat(chunks).toString("utf8"),
        });
        if (redirect)
          response
            .writeHead(302, { location: "https://elsewhere.example/api/agent/register" })
            .end();
        else
          response
            .writeHead(201, { "content-type": "application/json" })
            .end(JSON.stringify(fixture.response));
      });
    },
    async (port, ca) => {
      const dial = () => registrationRequest(link, hostKey.csrPem, port, loopbackLookup, ca, proxy);
      expect((await dial()).agentId).toBe(fixture.response.agentId);
      expect((await dial()).agentId).toBe(fixture.response.agentId);
      redirect = true;
      await expect(dial()).rejects.toThrowError("Enrollment unavailable");
      await expect(
        registrationRequest(
          { ...link, origin: "https://elsewhere.example" },
          hostKey.csrPem,
          port,
          loopbackLookup,
          ca,
          proxy,
        ),
      ).rejects.toThrowError("Invalid Agent Host header configuration");
    },
  );
  expect(seen).toHaveLength(3);
  for (const attempt of seen) {
    expect(attempt.host).toBe("enroll.example");
    expect(attempt.header).toBe(secret);
    expect(attempt.body).not.toContain(secret);
    expect(JSON.parse(attempt.body)).toEqual({ token: link.token, csrPem: hostKey.csrPem });
  }
});

test("registration uses native TLS and rejects redirect, malformed reply and wrong server identity", async () => {
  const fixture = await certificateFixture();
  const hostKey = await createHostKeyAndCsr();
  const link = parseEnrollmentLink(
    `https://enroll.example/connect#${Buffer.alloc(32, 7).toString("base64url")}`,
  );
  let mode = "valid";
  let requests = 0;
  await withTlsFixture(
    "enroll.example",
    (_request, response) => {
      requests++;
      if (mode === "redirect") {
        response.writeHead(302, { location: "https://elsewhere.example/" });
        response.end();
        return;
      }
      if (mode === "oversize") {
        response.writeHead(201, { "content-type": "application/json" });
        response.end(Buffer.alloc(16_385, 65));
        return;
      }
      if (mode === "invalid-utf8") {
        response.writeHead(201, { "content-type": "application/json" });
        response.end(Buffer.from([0xff]));
        return;
      }
      if (mode === "duplicate") {
        response.writeHead(201, { "content-type": "application/json" });
        const valid = JSON.stringify(fixture.response);
        response.end(valid.replace('"agentId":', '"agentId":"duplicate","agentId":'));
        return;
      }
      response.writeHead(201, { "content-type": "application/json; charset=utf-8" });
      response.end(mode === "malformed" ? "{}" : JSON.stringify(fixture.response));
    },
    async (port, ca) => {
      const dial = () => registrationRequest(link, hostKey.csrPem, port, loopbackLookup, ca);
      expect((await dial()).agentId).toBe(fixture.response.agentId);
      mode = "redirect";
      await expect(dial()).rejects.toThrow();
      mode = "malformed";
      await expect(dial()).rejects.toThrow();
      mode = "oversize";
      await expect(dial()).rejects.toThrow();
      mode = "invalid-utf8";
      await expect(dial()).rejects.toThrow();
      mode = "duplicate";
      await expect(dial()).rejects.toThrow();
    },
  );
  expect(requests).toBe(6);
  await withTlsFixture(
    "wrong.example",
    (_request, response) => {
      response.end();
    },
    async (port, ca) => {
      const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
      try {
        await expect(
          registrationRequest(link, hostKey.csrPem, port, loopbackLookup, ca),
        ).rejects.toThrow();
      } finally {
        if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
        else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous;
      }
    },
  );
});

test(
  "lost acknowledgement and deadline leave no claimed registration",
  { timeout: 10_000 },
  async () => {
    const hostKey = await createHostKeyAndCsr();
    const link = parseEnrollmentLink(
      `https://enroll.example/connect#${Buffer.alloc(32, 8).toString("base64url")}`,
    );
    let mode = "lost";
    await withTlsFixture(
      "enroll.example",
      (request, _response) => {
        if (mode === "lost") request.socket.destroy();
      },
      async (port, ca) => {
        const dial = () => registrationRequest(link, hostKey.csrPem, port, loopbackLookup, ca);
        await expect(dial()).rejects.toThrow();
        mode = "slow";
        const began = Date.now();
        await expect(dial()).rejects.toThrow();
        expect(Date.now() - began).toBeGreaterThanOrEqual(4_000);
        expect(Date.now() - began).toBeLessThan(8_000);
      },
    );
  },
);
