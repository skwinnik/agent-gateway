import { test, expect } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { createPublicKey, X509Certificate } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer as createTlsServer, request as httpsRequest } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withAdministration } from "./administrative-scenarios.mjs";
import { transportEnvironment } from "./administrative-jwks.mjs";
import { launch, ready, stop } from "../source-fixture.mjs";
import { rawRequest } from "./administrative-http.mjs";
import { createHostKeyAndCsr } from "../../apps/agent-host/src/host-identity.ts";

const origin = "https://agent.example.test";
let requestNumber = 0;
function request(options, body) {
  const number = ++requestNumber;
  return new Promise((resolveRequest, reject) => {
    const operation = options.tls ? httpsRequest : httpRequest;
    const outgoing = operation(
      {
        host: "127.0.0.1",
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
        ...(options.tls ? { servername: "agent.example.test", ca: options.ca } : {}),
        timeout: 5000,
      },
      (incoming) => {
        const chunks = [];
        incoming.on("data", (part) => chunks.push(part));
        incoming.once("end", () =>
          resolveRequest({
            status: incoming.statusCode,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    outgoing.once("timeout", () => outgoing.destroy(new Error("Local request deadline")));
    outgoing.once("error", (error) =>
      reject(
        new Error(
          `Local request ${number} (${options.method} ${options.path}) failed: ${error.message}`,
        ),
      ),
    );
    outgoing.end(body);
  });
}
function json(value) {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error("Invalid response JSON");
  }
}
function tlsProxy(key, cert) {
  return createTlsServer({ key, cert }, (incoming, outgoing) => {
    const forward = httpRequest(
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
    forward.once("error", () => {
      if (!outgoing.writableEnded) outgoing.destroy();
    });
    incoming.pipe(forward);
  });
}
function listen(server) {
  return new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string") reject(new Error("Missing TLS port"));
      else resolveListen(address.port);
    });
  });
}
export function registryAcceptance(options = {}) {
  test("accepted gateway registry, CSRF, native TLS enrollment and durable one-use state", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "registry-package-"));
    const serverKey = join(scratch, "server.key");
    const serverCert = join(scratch, "server.crt");
    let proxy;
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
          serverKey,
          "-out",
          serverCert,
        ],
        { timeout: 5000, stdio: "ignore" },
      );
      const client = await createHostKeyAndCsr();
      const ca = readFileSync(serverCert);
      proxy = tlsProxy(readFileSync(serverKey), ca);
      const port = await listen(proxy);
      await withAdministration(
        async (gateway) => {
          const assertion = gateway.key.assertion();
          const host = gateway.config.GATEWAY_ADMIN_HOST;
          const authorized = { Host: host, "Cf-Access-Jwt-Assertion": assertion };
          const mutation = {
            ...authorized,
            Origin: `https://${host}`,
            "Content-Type": "application/json",
          };
          const status = await gateway.request(assertion).done;
          expect(status.status).toBe(200);
          expect(Object.keys(json(status.body)).sort()).toEqual(["revision", "storageMode"]);
          expect(
            (await rawRequest("/healthz", { headers: [["Host", "agent.example.test"]] })).body,
          ).toBe("ok");
          expect(
            (await rawRequest("/revision", { headers: [["Host", "agent.example.test"]] })).status,
          ).toBe(200);
          const list = await gateway.request(assertion, { target: "/api/admin/registry" }).done;
          expect(list.status).toBe(200);
          expect(json(list.body).defaultTtlMinutes).toBe(15);
          expect(
            (
              await gateway.request(
                gateway.key.assertion({ exp: Math.floor(Date.now() / 1000) - 1 }),
                { target: "/api/admin/registry" },
              ).done
            ).status,
          ).toBe(403);
          const denied = await request(
            {
              port: 8080,
              method: "POST",
              path: "/api/admin/registry/links",
              headers: { ...authorized, "Content-Type": "application/json" },
            },
            "{}",
          );
          expect(denied.status).toBe(403);
          expect(
            (
              await request(
                {
                  port: 8080,
                  method: "POST",
                  path: "/api/admin/registry/links",
                  headers: { ...mutation, Origin: [mutation.Origin, mutation.Origin] },
                },
                "{}",
              )
            ).status,
          ).toBe(403);
          const defaults = await request(
            { port: 8080, method: "PUT", path: "/api/admin/registry/defaults", headers: mutation },
            JSON.stringify({ ttlMinutes: 20 }),
          );
          expect(defaults.status).toBe(200);
          expect(json(defaults.body).defaultTtlMinutes).toBe(20);
          const issued = await request(
            { port: 8080, method: "POST", path: "/api/admin/registry/links", headers: mutation },
            "{}",
          );
          expect(issued.status).toBe(200);
          const issue = json(issued.body);
          expect(typeof issue.url === "string" && issue.url.startsWith(`${origin}/connect#`)).toBe(
            true,
          );
          const token = issue.url.split("#")[1];
          const afterIssue = await gateway.request(assertion, { target: "/api/admin/registry" })
            .done;
          expect(afterIssue.status).toBe(200);
          expect(afterIssue.body.includes(token)).toBe(false);
          const csrPem = client.csrPem;
          const enrollment = JSON.stringify({ token, csrPem });
          const native = {
            port,
            tls: true,
            ca,
            method: "POST",
            path: "/api/agent/register",
            headers: { Host: "agent.example.test", "Content-Type": "application/json" },
          };
          expect(
            (
              await request(
                { ...native, headers: { ...native.headers, Host: "wrong.example.test" } },
                enrollment,
              )
            ).status,
          ).toBe(404);
          const [first, second] = await Promise.all([
            request(native, enrollment),
            request(native, enrollment),
          ]);
          expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 409]);
          const registered = json((first.status === 201 ? first : second).body);
          const leaf = new X509Certificate(registered.certificatePem);
          const issuer = new X509Certificate(registered.issuerCertificatePem);
          expect(leaf.verify(issuer.publicKey)).toBe(true);
          expect(leaf.publicKey.export({ type: "spki", format: "der" })).toEqual(
            createPublicKey(client.privateKeyPem).export({ type: "spki", format: "der" }),
          );
          expect(
            leaf.subjectAltName.includes(`urn:agent-gateway:agent:${registered.agentId}`),
          ).toBe(true);
          expect((await request(native, enrollment)).status).toBe(409);
          const disable = await request(
            {
              port: 8080,
              method: "POST",
              path: "/api/admin/registry/agents/disable",
              headers: mutation,
            },
            JSON.stringify({ id: registered.agentId, disabled: true }),
          );
          expect(disable.status).toBe(200);
          const enabled = await request(
            {
              port: 8080,
              method: "POST",
              path: "/api/admin/registry/agents/disable",
              headers: mutation,
            },
            JSON.stringify({ id: registered.agentId, disabled: false }),
          );
          expect(enabled.status).toBe(200);
          expect(
            (
              await request(
                {
                  port: 8080,
                  method: "POST",
                  path: "/api/admin/registry/agents/disable",
                  headers: mutation,
                },
                JSON.stringify({ id: registered.agentId, disabled: true }),
              )
            ).status,
          ).toBe(200);
          const revokedIssue = await request(
            { port: 8080, method: "POST", path: "/api/admin/registry/links", headers: mutation },
            "{}",
          );
          expect(revokedIssue.status).toBe(200);
          const revocation = json(revokedIssue.body);
          const revoke = await request(
            {
              port: 8080,
              method: "POST",
              path: "/api/admin/registry/links/revoke",
              headers: mutation,
            },
            JSON.stringify({ id: revocation.id }),
          );
          expect(revoke.status).toBe(200);
          expect(
            (await request(native, JSON.stringify({ token: revocation.url.split("#")[1], csrPem })))
              .status,
          ).toBe(409);
          const finalList = await gateway.request(assertion, { target: "/api/admin/registry" })
            .done;
          expect(finalList.status).toBe(200);
          expect(
            json(finalList.body).agents.some(
              (item) => item.id === registered.agentId && item.disabled === true,
            ),
          ).toBe(true);
          expect(
            (await gateway.request(assertion, { target: "/api/agent/unknown" }).done).status,
          ).toBe(404);
          gateway.child.child.kill("SIGTERM");
          const stopped = await gateway.child.done;
          expect(stopped.code).toBe(0);
          const restarted = launch(
            gateway.child.child.spawnargs[1],
            ["--state-dir", gateway.stateDir],
            { ...gateway.config, ...transportEnvironment(gateway.service) },
          );
          try {
            await ready(restarted);
            const reopened = await rawRequest("/api/admin/registry", {
              headers: [
                ["Host", host],
                ["Cf-Access-Jwt-Assertion", assertion],
              ],
            });
            expect(reopened.status).toBe(200);
            const saved = json(reopened.body);
            expect(
              saved.agents.some((item) => item.id === registered.agentId && item.disabled === true),
            ).toBe(true);
            expect(saved.links.some((item) => item.id === issue.id)).toBe(false);
            expect((await request(native, enrollment)).status).toBe(409);
          } finally {
            restarted.child.kill("SIGTERM");
            await stop(restarted);
          }
        },
        { ...options, configured: true, configuration: { GATEWAY_AGENT_ORIGIN: origin } },
      );
    } finally {
      if (proxy)
        await new Promise((resolveClose) => {
          proxy.close(resolveClose);
          proxy.closeAllConnections();
        });
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 30000);
}
