import { expect, test } from "vite-plus/test";
import { randomBytes, X509Certificate } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { createServer as createTlsServer, request as httpsRequest } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CertificationRequest } from "pkijs";

async function csr(): Promise<{ pem: string; spki: Buffer }> {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const request = new CertificationRequest();
  await request.subjectPublicKeyInfo.importKey(keys.publicKey);
  await request.sign(keys.privateKey, "SHA-256");
  const bytes = Buffer.from(request.toSchema(true).toBER());
  return {
    pem: `-----BEGIN CERTIFICATE REQUEST-----\n${bytes
      .toString("base64")
      .match(/.{1,64}/g)
      ?.join("\n")}\n-----END CERTIFICATE REQUEST-----\n`,
    spki: Buffer.from(await crypto.subtle.exportKey("spki", keys.publicKey)),
  };
}
function message(child: ReturnType<typeof spawn>, type: string): Promise<void> {
  return new Promise((resolveMessage, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Fixture deadline"));
    }, 10000);
    const received = (value: unknown) => {
      if (typeof value === "object" && value !== null && "type" in value && value.type === type) {
        cleanup();
        resolveMessage();
      }
    };
    const exited = () => {
      cleanup();
      reject(new Error("Fixture exited"));
    };
    const cleanup = () => {
      clearTimeout(timer);
      child.off("message", received);
      child.off("exit", exited);
    };
    child.on("message", received);
    child.once("exit", exited);
  });
}
function listen(
  server: ReturnType<typeof createServer> | ReturnType<typeof createTlsServer>,
): Promise<number> {
  return new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (typeof address !== "object" || address === null) reject(new Error("Missing listener"));
      else resolveListen(address.port);
    });
  });
}
function close(
  server: ReturnType<typeof createServer> | ReturnType<typeof createTlsServer>,
): Promise<void> {
  return new Promise((resolveClose) => {
    server.close(() => resolveClose());
    server.closeAllConnections();
  });
}
function nativeRequest(
  port: number,
  ca: Buffer,
  path: string,
  method: string,
  host: string,
  body?: string,
  extra: Record<string, string | string[]> = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolveRequest, reject) => {
    const request = httpsRequest(
      {
        host: "127.0.0.1",
        port,
        servername: "agent.example.test",
        ca,
        method,
        path,
        headers: { Host: host, ...(body ? { "Content-Type": "application/json" } : {}), ...extra },
        timeout: 5000,
      },
      (response) => {
        const parts: Buffer[] = [];
        response.on("data", (part: Buffer) => parts.push(part));
        response.once("end", () =>
          resolveRequest({
            status: response.statusCode ?? 0,
            body: Buffer.concat(parts).toString("utf8"),
          }),
        );
      },
    );
    request.once("timeout", () => request.destroy(new Error("Native deadline")));
    request.once("error", reject);
    request.end(body);
  });
}

test("independent native TLS client proves P-256 key and one-use enrollment across a process", async () => {
  const root = mkdtempSync(join(tmpdir(), "registry-native-"));
  const keyFile = join(root, "tls.key");
  const certFile = join(root, "tls.crt");
  let child: ReturnType<typeof spawn> | undefined;
  let proxy: ReturnType<typeof createTlsServer> | undefined;
  try {
    execFileSync(
      "openssl",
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
        keyFile,
        "-out",
        certFile,
      ],
      { timeout: 5000, stdio: "ignore" },
    );
    child = spawn(
      process.execPath,
      ["--experimental-strip-types", resolve("tests/fixtures/registry-native-gateway.ts")],
      { stdio: ["ignore", "pipe", "pipe", "ipc"] },
    );
    await message(child, "ready");
    const token = randomBytes(32).toString("base64url");
    const seeded = message(child, "seeded");
    child.send({ token });
    await seeded;
    proxy = createTlsServer(
      { key: readFileSync(keyFile), cert: readFileSync(certFile) },
      (incoming, outgoing) => {
        const forwarded = httpRequest(
          {
            host: "127.0.0.1",
            port: 8080,
            method: incoming.method,
            path: incoming.url,
            headers: incoming.headers,
          },
          (result) => {
            outgoing.writeHead(result.statusCode ?? 502, result.headers);
            result.pipe(outgoing);
          },
        );
        forwarded.once("error", () => {
          if (!outgoing.writableEnded) outgoing.destroy();
        });
        incoming.once("close", () => {
          if (!incoming.complete) forwarded.destroy();
        });
        incoming.pipe(forwarded);
      },
    );
    const port = await listen(proxy);
    const ca = readFileSync(certFile);
    const independent = await csr();
    const body = JSON.stringify({ token, csrPem: independent.pem });
    expect(
      (
        await nativeRequest(
          port,
          ca,
          "/api/agent/register",
          "POST",
          "agent.example.test",
          `{"token":"${token}","\\u0074oken":"${token}","csrPem":${JSON.stringify(independent.pem)}}`,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await nativeRequest(
          port,
          ca,
          "/api/agent/register",
          "POST",
          "agent.example.test",
          "x".repeat(8193),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await nativeRequest(port, ca, "/api/admin/registry", "GET", "admin.example.test", "{}", {
          "Cf-Access-Jwt-Assertion": "synthetic-access",
        })
      ).status,
    ).toBe(400);
    expect(
      (await nativeRequest(port, ca, "/api/agent/register", "POST", "wrong.example.test", body))
        .status,
    ).toBe(404);
    expect(
      (await nativeRequest(port, ca, "/api/agent/register?x", "POST", "agent.example.test", body))
        .status,
    ).toBe(404);
    const [first, second] = await Promise.all([
      nativeRequest(port, ca, "/api/agent/register", "POST", "agent.example.test", body),
      nativeRequest(port, ca, "/api/agent/register", "POST", "agent.example.test", body),
    ]);
    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const accepted = first.status === 201 ? first : second;
    const parsed: unknown = JSON.parse(accepted.body);
    expect(
      typeof parsed === "object" &&
        parsed !== null &&
        "agentId" in parsed &&
        typeof parsed.agentId === "string",
    ).toBe(true);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("agentId" in parsed) ||
      typeof parsed.agentId !== "string" ||
      !("certificatePem" in parsed) ||
      typeof parsed.certificatePem !== "string" ||
      !("issuerCertificatePem" in parsed) ||
      typeof parsed.issuerCertificatePem !== "string"
    )
      throw new Error("Invalid native response");
    const leaf = new X509Certificate(parsed.certificatePem);
    const issuer = new X509Certificate(parsed.issuerCertificatePem);
    expect(leaf.verify(issuer.publicKey)).toBe(true);
    expect(issuer.verify(issuer.publicKey)).toBe(true);
    expect(leaf.publicKey.export({ type: "spki", format: "der" })).toEqual(independent.spki);
    expect(leaf.subject).toContain(parsed.agentId);
    expect(leaf.subjectAltName).toContain(`urn:agent-gateway:agent:${parsed.agentId}`);
    expect(
      (await nativeRequest(port, ca, "/api/agent/register", "POST", "agent.example.test", body))
        .status,
    ).toBe(409);
    const assertion = { "Cf-Access-Jwt-Assertion": "synthetic-access" };
    expect(
      (await nativeRequest(port, ca, "/api/admin/registry", "GET", "admin.example.test")).status,
    ).toBe(403);
    expect(
      (
        await nativeRequest(
          port,
          ca,
          "/api/admin/registry",
          "GET",
          "wrong.example.test",
          undefined,
          assertion,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await nativeRequest(
          port,
          ca,
          "/api/admin/registry?x",
          "GET",
          "admin.example.test",
          undefined,
          assertion,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await nativeRequest(port, ca, "/", "GET", "admin.example.test", undefined, assertion)
      ).body.includes('data-registry="enabled"'),
    ).toBe(true);
    const status = await nativeRequest(
      port,
      ca,
      "/api/admin/status",
      "GET",
      "admin.example.test",
      undefined,
      assertion,
    );
    expect(status.status).toBe(200);
    expect(Object.keys(JSON.parse(status.body)).sort()).toEqual(["revision", "storageMode"]);
    const registry = await nativeRequest(
      port,
      ca,
      "/api/admin/registry",
      "GET",
      "admin.example.test",
      undefined,
      assertion,
    );
    expect(registry.status).toBe(200);
    const listed: unknown = JSON.parse(registry.body);
    if (
      typeof listed !== "object" ||
      listed === null ||
      !("agents" in listed) ||
      !Array.isArray(listed.agents)
    )
      throw new Error("Invalid registry response");
    expect(listed.agents.length).toBe(1);
    const issueTarget = "/api/admin/registry/links";
    expect(
      (await nativeRequest(port, ca, issueTarget, "POST", "admin.example.test", "{}", assertion))
        .status,
    ).toBe(403);
    expect(
      (
        await nativeRequest(port, ca, issueTarget, "POST", "admin.example.test", "{}", {
          ...assertion,
          Origin: ["https://admin.example.test", "https://admin.example.test"],
        })
      ).status,
    ).toBe(403);
    const csrf = { ...assertion, Origin: "https://admin.example.test" };
    expect(
      (
        await nativeRequest(
          port,
          ca,
          "/api/admin/registry/defaults",
          "PUT",
          "admin.example.test",
          '{"ttlMinutes":15,"\\u0074tlMinutes":20}',
          csrf,
        )
      ).status,
    ).toBe(400);
    const issued = await nativeRequest(
      port,
      ca,
      issueTarget,
      "POST",
      "admin.example.test",
      "{}",
      csrf,
    );
    expect(issued.status).toBe(200);
    const pendingAccess = await new Promise<ReturnType<typeof httpsRequest>>(
      (resolvePending, rejectPending) => {
        const request = httpsRequest(
          {
            host: "127.0.0.1",
            port,
            servername: "agent.example.test",
            ca,
            method: "POST",
            path: "/api/admin/registry/links",
            headers: {
              Host: "admin.example.test",
              "Content-Type": "application/json",
              "Content-Length": "2",
              ...csrf,
            },
          },
          (response) => {
            response.resume();
            response.once("end", () => {
              if (response.statusCode !== 403)
                rejectPending(new Error("Expired Access was accepted"));
            });
          },
        );
        request.once("error", rejectPending);
        request.flushHeaders();
        resolvePending(request);
      },
    );
    const expired = message(child, "access-changed");
    child.send("expire-access");
    await expired;
    const deniedAfterBody = new Promise<number>((resolveDenied, rejectDenied) => {
      pendingAccess.once("response", (response) => {
        response.resume();
        response.once("end", () => resolveDenied(response.statusCode ?? 0));
      });
      pendingAccess.once("error", rejectDenied);
    });
    pendingAccess.end("{}");
    expect(await deniedAfterBody).toBe(403);
    const restored = message(child, "access-changed");
    child.send("restore-access");
    await restored;
    const afterExpiredAccess = await nativeRequest(
      port,
      ca,
      "/api/admin/registry",
      "GET",
      "admin.example.test",
      undefined,
      assertion,
    );
    expect(JSON.parse(afterExpiredAccess.body).links).toHaveLength(1);
    const issuedValue: unknown = JSON.parse(issued.body);
    if (
      typeof issuedValue !== "object" ||
      issuedValue === null ||
      !("url" in issuedValue) ||
      typeof issuedValue.url !== "string"
    )
      throw new Error("Invalid issue response");
    expect(issuedValue.url.startsWith("https://agent.example.test/connect#")).toBe(true);
    const afterIssue = await nativeRequest(
      port,
      ca,
      "/api/admin/registry",
      "GET",
      "admin.example.test",
      undefined,
      assertion,
    );
    expect(afterIssue.status).toBe(200);
    expect(afterIssue.body.includes(issuedValue.url)).toBe(false);
    if (!("id" in issuedValue) || typeof issuedValue.id !== "string")
      throw new Error("Invalid issued link");
    const armRevocation = message(child, "sign-armed");
    child.send("hold-sign");
    await armRevocation;
    const heldRevocation = message(child, "crypto-held");
    const pendingRevocation = nativeRequest(
      port,
      ca,
      "/api/agent/register",
      "POST",
      "agent.example.test",
      JSON.stringify({ token: issuedValue.url.split("#")[1], csrPem: independent.pem }),
    );
    await heldRevocation;
    expect(
      (
        await nativeRequest(
          port,
          ca,
          "/api/admin/registry/links/revoke",
          "POST",
          "admin.example.test",
          JSON.stringify({ id: issuedValue.id }),
          csrf,
        )
      ).status,
    ).toBe(200);
    const releasedRevocation = message(child, "sign-released");
    child.send("release-sign");
    await releasedRevocation;
    expect((await pendingRevocation).status).toBe(409);
    const expiring = await nativeRequest(
      port,
      ca,
      issueTarget,
      "POST",
      "admin.example.test",
      "{}",
      csrf,
    );
    expect(expiring.status).toBe(200);
    const expiringValue: unknown = JSON.parse(expiring.body);
    if (
      typeof expiringValue !== "object" ||
      expiringValue === null ||
      !("url" in expiringValue) ||
      typeof expiringValue.url !== "string"
    )
      throw new Error("Invalid expiring link");
    const armExpiry = message(child, "sign-armed");
    child.send("hold-sign");
    await armExpiry;
    const heldExpiry = message(child, "crypto-held");
    const pendingExpiry = nativeRequest(
      port,
      ca,
      "/api/agent/register",
      "POST",
      "agent.example.test",
      JSON.stringify({ token: expiringValue.url.split("#")[1], csrPem: independent.pem }),
    );
    await heldExpiry;
    const expiredLink = message(child, "link-expired");
    child.send("expire-link");
    await expiredLink;
    const releasedExpiry = message(child, "sign-released");
    child.send("release-sign");
    await releasedExpiry;
    expect((await pendingExpiry).status).toBe(409);
    const afterInFlight = await nativeRequest(
      port,
      ca,
      "/api/admin/registry",
      "GET",
      "admin.example.test",
      undefined,
      assertion,
    );
    expect(JSON.parse(afterInFlight.body).agents).toHaveLength(1);
    const failingStore = message(child, "store-changed");
    child.send("fail-store");
    await failingStore;
    expect(
      (
        await nativeRequest(
          port,
          ca,
          "/api/admin/registry",
          "GET",
          "admin.example.test",
          undefined,
          assertion,
        )
      ).status,
    ).toBe(503);
    const restoredStore = message(child, "store-changed");
    child.send("restore-store");
    await restoredStore;
    const disable = await nativeRequest(
      port,
      ca,
      "/api/admin/registry/agents/disable",
      "POST",
      "admin.example.test",
      JSON.stringify({ id: parsed.agentId, disabled: true }),
      csrf,
    );
    expect(disable.status).toBe(200);
    expect(
      (
        await nativeRequest(
          port,
          ca,
          "/api/admin/registry",
          "GET",
          "admin.example.test",
          undefined,
          assertion,
        )
      ).body.includes('"disabled":true'),
    ).toBe(true);
    const heldRequests = Array.from({ length: 8 }, () => {
      const request = httpsRequest({
        host: "127.0.0.1",
        port,
        servername: "agent.example.test",
        ca,
        method: "POST",
        path: "/api/agent/register",
        headers: {
          Host: "agent.example.test",
          "Content-Type": "application/json",
          "Content-Length": "1000",
        },
      });
      request.on("error", () => {});
      request.on("response", (response) => response.resume());
      request.write("{");
      return request;
    });
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
    expect(
      (await nativeRequest(port, ca, "/api/agent/register", "POST", "agent.example.test", body))
        .status,
    ).toBe(503);
    heldRequests.forEach((request) => request.destroy());
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
    const slowElapsed = await new Promise<number>((resolveSlow, rejectSlow) => {
      const started = Date.now();
      const slow = httpsRequest({
        host: "127.0.0.1",
        port,
        servername: "agent.example.test",
        ca,
        method: "POST",
        path: "/api/agent/register",
        headers: {
          Host: "agent.example.test",
          "Content-Type": "application/json",
          "Content-Length": "1000",
        },
      });
      const safety = setTimeout(() => {
        slow.destroy();
        rejectSlow(new Error("Slow request exceeded deadline"));
      }, 7000);
      slow.once("response", (response) => {
        response.resume();
        clearTimeout(safety);
        resolveSlow(Date.now() - started);
      });
      slow.once("error", () => {
        clearTimeout(safety);
        resolveSlow(Date.now() - started);
      });
      slow.write("{");
    });
    expect(slowElapsed >= 4500 && slowElapsed < 7000).toBe(true);
    const pendingClosed = new Promise<void>((resolveClosed, rejectClosed) => {
      const pending = httpsRequest({
        host: "127.0.0.1",
        port,
        servername: "agent.example.test",
        ca,
        method: "POST",
        path: "/api/agent/register",
        headers: {
          Host: "agent.example.test",
          "Content-Type": "application/json",
          "Content-Length": "1000",
        },
      });
      const safety = setTimeout(() => {
        pending.destroy();
        rejectClosed(new Error("Shutdown left a request pending"));
      }, 5000);
      pending.once("response", (response) => {
        response.resume();
        clearTimeout(safety);
        rejectClosed(new Error("Shutdown sent a late response"));
      });
      pending.once("error", () => {
        clearTimeout(safety);
        resolveClosed();
      });
      pending.write("{");
    });
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
    child.kill("SIGTERM");
    await pendingClosed;
    child.disconnect();
    await new Promise<void>((resolveExit) => {
      const timer = setTimeout(() => child?.kill("SIGKILL"), 2000);
      if (child?.exitCode !== null) {
        clearTimeout(timer);
        resolveExit();
      } else
        child?.once("exit", () => {
          clearTimeout(timer);
          resolveExit();
        });
    });
    child = spawn(
      process.execPath,
      ["--experimental-strip-types", resolve("tests/fixtures/registry-native-gateway.ts")],
      { stdio: ["ignore", "pipe", "pipe", "ipc"] },
    );
    await message(child, "ready");
    const seededAgain = message(child, "seeded");
    child.send({ token });
    await seededAgain;
    const armed = message(child, "sign-armed");
    child.send("hold-sign");
    await armed;
    const cryptoHeld = message(child, "crypto-held");
    const interrupted = nativeRequest(
      port,
      ca,
      "/api/agent/register",
      "POST",
      "agent.example.test",
      body,
    );
    await cryptoHeld;
    child.kill("SIGINT");
    await expect(interrupted).rejects.toThrow();
    child.disconnect();
  } finally {
    if (proxy) await close(proxy);
    if (child) {
      child.kill("SIGTERM");
      await new Promise<void>((resolveExit) => {
        const timer = setTimeout(() => {
          child?.kill("SIGKILL");
          resolveExit();
        }, 5000);
        if (child?.exitCode !== null) {
          clearTimeout(timer);
          resolveExit();
        } else
          child?.once("exit", () => {
            clearTimeout(timer);
            resolveExit();
          });
      });
    }
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
