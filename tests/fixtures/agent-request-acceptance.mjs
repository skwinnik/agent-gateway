import { test, expect } from "vite-plus/test";
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../../packages/process-storage/src/index.ts";
import { createHostKeyAndCsr } from "../../apps/agent-host/src/host-identity.ts";
import { prepareSignedRequest } from "../../apps/agent-host/src/signed-request.ts";
import { withAdministration } from "./administrative-scenarios.mjs";
import { transportEnvironment } from "./administrative-jwks.mjs";
import { launch, ready, stop } from "../source-fixture.mjs";
import {
  agentRequestEdge,
  listenAgentEdge,
  closeAgentEdge,
  edgeRequest,
  stalledEdgeRequest,
} from "./agent-request-edge.mjs";
import { hostRequest, nativeSignedRequest, proofNonce } from "./agent-request-clients.mjs";

const origin = "https://agent.example.test";
const authority = "agent.example.test";
const eventTarget = "/api/agent/events";
const tunnelTarget = "/api/agent/tunnel";

function parsed(body) {
  const value = JSON.parse(body);
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid synthetic response");
  return value;
}

function noOperation(response) {
  expect(response.status, "valid proof remains unsupported").toBe(501);
  expect(response.upgraded, "never upgrades").toBe(false);
  expect(response.body.length <= 1024, "bounded unsupported response").toBe(true);
  expect(response.headers["cache-control"], "unsupported response is not cacheable").toBe(
    "no-store",
  );
  expect(response.headers.location, "no redirect").toBeUndefined();
  expect(response.headers["sec-websocket-accept"], "no handshake").toBeUndefined();
  expect(response.headers["receipt"], "no receipt").toBeUndefined();
}

function upgraded(response) {
  expect(response.status, "valid signed upgrade").toBe(101);
  expect(response.upgraded).toBe(true);
  expect(typeof response.headers["sec-websocket-accept"]).toBe("string");
  expect(response.headers.receipt).toBeUndefined();
}

function denied(response) {
  expect(response.status, "invalid agent proof").toBe(403);
  expect(response.upgraded, "denial never upgrades").toBe(false);
  expect(response.body, "neutral denial body").toBe("");
  expect(response.headers["cache-control"], "denial is not cacheable").toBe("no-store");
  expect(response.headers.location, "no redirect").toBeUndefined();
  expect(response.headers["www-authenticate"], "no challenge").toBeUndefined();
}

function pairs(headers) {
  return Object.entries(headers);
}

export function agentRequestAcceptance(options = {}) {
  test("accepted signed agent POST and upgrade, replay, revocation, restart and Access isolation", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "agent-request-package-"));
    const keyFile = join(scratch, "edge.key");
    const certFile = join(scratch, "edge.crt");
    let edge;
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
      const ca = readFileSync(certFile);
      edge = agentRequestEdge(readFileSync(keyFile), ca);
      const port = await listenAgentEdge(edge);
      let phase = "setup";
      const send = (request) =>
        edgeRequest({ port, ca, ...request }).catch((error) => {
          throw new Error(`Local edge phase ${phase}: ${error.message}`);
        });
      await withAdministration(
        async (gateway) => {
          const assertion = gateway.key.assertion();
          const adminHost = gateway.config.GATEWAY_ADMIN_HOST;
          const mutation = {
            Host: adminHost,
            "Cf-Access-Jwt-Assertion": assertion,
            Origin: `https://${adminHost}`,
            "Content-Type": "application/json",
          };
          const admin = (method, target, body) =>
            send({
              method,
              target,
              headers: pairs(mutation),
              body: JSON.stringify(body),
            });
          const enroll = async (client) => {
            const issued = await admin("POST", "/api/admin/registry/links", {});
            expect(issued.status, "synthetic link issued").toBe(200);
            const link = parsed(issued.body);
            const response = await send({
              method: "POST",
              target: "/api/agent/register",
              headers: [
                ["Host", authority],
                ["Content-Type", "application/json"],
              ],
              body: JSON.stringify({ token: link.url.split("#")[1], csrPem: client.csrPem }),
            });
            expect(response.status, "synthetic enrollment").toBe(201);
            return parsed(response.body);
          };
          const hostKey = await createHostKeyAndCsr();
          const nativeKey = await createHostKeyAndCsr();
          const hostEnrollment = await enroll(hostKey);
          const nativeEnrollment = await enroll(nativeKey);
          const hostDir = join(scratch, "host-state");
          const hostStore = openStore({ role: "agent-host", stateDir: hostDir, create: true });
          try {
            hostStore.transaction((tx) =>
              tx.beginHostIdentity({
                origin,
                privateKeyPem: hostKey.privateKeyPem,
              }),
            );
            hostStore.transaction((tx) =>
              tx.completeHostIdentity({
                origin,
                agentId: hostEnrollment.agentId,
                certificatePem: hostEnrollment.certificatePem,
                issuerCertificatePem: hostEnrollment.issuerCertificatePem,
                issuerFingerprint: createHash("sha256")
                  .update(new X509Certificate(hostEnrollment.issuerCertificatePem).raw)
                  .digest("hex"),
              }),
            );
          } finally {
            hostStore.close();
          }
          const prepare = (kind, body) =>
            prepareSignedRequest({
              stateDir: hostDir,
              kind,
              requestUrl: `${origin}${kind === "event" ? eventTarget : tunnelTarget}`,
              proxyConfig: { origin, httpHeaders: { "X-Synthetic-Proxy": "local-edge" } },
              ...(body === undefined ? {} : { body }),
            });
          const native = (kind, extras = {}) =>
            nativeSignedRequest({
              certificatePem: nativeEnrollment.certificatePem,
              privateKeyPem: nativeKey.privateKeyPem,
              kind,
              ...extras,
            });

          // Existing behavior and exact routing are positive controls before the first 06 assertion.
          phase = "positive controls";
          const health = await send({
            method: "GET",
            target: "/healthz",
            headers: [["Host", authority]],
          });
          expect(health.status).toBe(200);
          expect(health.body).toBe("ok");
          const revision = await send({
            method: "GET",
            target: "/revision",
            headers: [["Host", authority]],
          });
          expect(revision.status).toBe(200);
          expect(revision.body).toBe(gateway.revision);
          expect((await gateway.request(assertion).done).status).toBe(200);
          expect((await gateway.request(null).done).status).toBe(403);
          expect(
            (
              await send({
                method: "GET",
                target: "/api/admin/status",
                headers: [["Host", authority]],
              })
            ).status,
          ).toBe(404);

          phase = "signed events";
          const eventBytes = Uint8Array.from([0, 1, 2, 255]);
          const hostEvent = hostRequest(await prepare("event", eventBytes));
          const nativeEvent = await native("event", { body: eventBytes });
          expect(
            hostEvent.headers.some(
              ([name, value]) => name === "X-Synthetic-Proxy" && value === "local-edge",
            ),
          ).toBe(true);
          noOperation(await send(hostEvent));
          denied(await send(hostEvent));
          const retry = hostRequest(await prepare("event", eventBytes));
          expect(Buffer.from(retry.body).equals(Buffer.from(hostEvent.body))).toBe(true);
          expect(
            proofNonce(retry.headers.find(([name]) => name === "signature-input")[1]),
          ).not.toBe(proofNonce(hostEvent.headers.find(([name]) => name === "signature-input")[1]));
          noOperation(await send(retry));

          noOperation(await send(nativeEvent));
          const badBody = {
            ...(await native("event", { body: eventBytes })),
            body: Uint8Array.of(9, 1, 2, 255),
          };
          denied(await send(badBody));
          noOperation(await send({ ...badBody, body: eventBytes }));
          const duplicateDigest = await native("event", { body: eventBytes });
          denied(
            await send({
              ...duplicateDigest,
              headers: [
                ...duplicateDigest.headers,
                [
                  "Content-Digest",
                  duplicateDigest.headers.find(([name]) => name === "content-digest")[1],
                ],
              ],
            }),
          );
          noOperation(await send(duplicateDigest));
          const duplicateSignature = await native("event", { body: eventBytes });
          denied(
            await send({
              ...duplicateSignature,
              headers: [
                ...duplicateSignature.headers,
                ["Signature", duplicateSignature.headers.find(([name]) => name === "signature")[1]],
              ],
            }),
          );
          const duplicateInput = await native("event", { body: eventBytes });
          denied(
            await send({
              ...duplicateInput,
              headers: [
                ...duplicateInput.headers,
                [
                  "Signature-Input",
                  duplicateInput.headers.find(([name]) => name === "signature-input")[1],
                ],
              ],
            }),
          );
          const missingInput = await native("event", { body: eventBytes });
          denied(
            await send({
              ...missingInput,
              headers: missingInput.headers.filter(([name]) => name !== "signature-input"),
            }),
          );
          const missingDigest = await native("event", { body: eventBytes });
          denied(
            await send({
              ...missingDigest,
              headers: missingDigest.headers.filter(([name]) => name !== "content-digest"),
            }),
          );
          const unsupportedDigest = await native("event", { body: eventBytes });
          denied(
            await send({
              ...unsupportedDigest,
              headers: unsupportedDigest.headers.map(([name, value]) =>
                name === "content-digest" ? [name, "sha-512=:AA==:"] : [name, value],
              ),
            }),
          );
          noOperation(await send(unsupportedDigest));
          const excessiveHeaders = await native("event", { body: eventBytes });
          const headerRejection = await send({
            ...excessiveHeaders,
            headers: [...excessiveHeaders.headers, ["X-Synthetic-Padding", "x".repeat(8192)]],
          });
          expect(headerRejection.status >= 400 && headerRejection.status < 500).toBe(true);
          noOperation(await send(excessiveHeaders));
          phase = "declared event length";
          const excessiveLength = await native("event", { body: eventBytes });
          // Reject the declaration before sending a body. Uploading after an early
          // close races the TLS relay's response with the upstream TCP reset.
          denied(
            await send({
              ...excessiveLength,
              headers: excessiveLength.headers.map(([name, value]) =>
                name === "content-length" ? [name, "65537"] : [name, value],
              ),
              body: undefined,
            }),
          );
          noOperation(await send(excessiveLength));

          phase = "event body boundary";
          const boundaryBytes = Buffer.alloc(65_536, 0xa5);
          noOperation(await send(await native("event", { body: boundaryBytes })));
          const streamed = (request) => {
            const split = request.body.length - 1;
            return {
              ...request,
              headers: [
                ...request.headers.filter(([name]) => name !== "content-length"),
                ["Transfer-Encoding", "chunked"],
              ],
              body: undefined,
              // Separate HTTP chunks exercise the accumulated byte limit, including
              // the final byte, without a Content-Length shortcut or digest mismatch.
              bodyChunks: [request.body.subarray(0, split), request.body.subarray(split)],
            };
          };
          noOperation(await send(streamed(await native("event", { body: boundaryBytes }))));
          const excessiveBody = await native("event", { body: Buffer.alloc(65_537, 0xa5) });
          denied(await send(streamed(excessiveBody)));
          const unspentNonce = proofNonce(
            excessiveBody.headers.find(([name]) => name === "signature-input")[1],
          );
          noOperation(await send(await native("event", { body: eventBytes, nonce: unspentNonce })));
          phase = "upgrades";
          const hostUpgrade = hostRequest(await prepare("upgrade"));
          phase = "host upgrade valid";
          upgraded(await send(hostUpgrade));
          phase = "host upgrade replay";
          denied(await send(hostUpgrade));
          phase = "host upgrade fresh";
          upgraded(await send(hostRequest(await prepare("upgrade"))));
          phase = "native upgrade valid";
          upgraded(await send(await native("upgrade")));
          phase = "wrong host";
          const wrongHost = await native("event", { body: eventBytes });
          const wrongAuthority = await send({
            ...wrongHost,
            headers: wrongHost.headers.map(([name, value]) =>
              name === "host" ? [name, "other.example.test"] : [name, value],
            ),
          });
          expect(
            [400, 403, 404].includes(wrongAuthority.status),
            "wrong authority has no access",
          ).toBe(true);
          phase = "duplicate host";
          const duplicateHost = await native("event", { body: eventBytes });
          const duplicated = await send({
            ...duplicateHost,
            headers: [...duplicateHost.headers, ["Host", authority]],
          });
          expect(
            [400, 403, 404].includes(duplicated.status),
            "duplicate authority has no access",
          ).toBe(true);
          phase = "wrong target";
          const wrongTarget = await native("event", { body: eventBytes });
          expect((await send({ ...wrongTarget, target: `${eventTarget}?x=1` })).status).toBe(404);
          expect((await send({ ...wrongTarget, target: "/api/admin/status" })).status).toBe(404);
          phase = "stale proof";
          const stale = await native("event", {
            body: eventBytes,
            created: Math.floor(Date.now() / 1000) - 600,
          });
          denied(await send(stale));
          const future = await native("event", {
            body: eventBytes,
            created: Math.floor(Date.now() / 1000) + 60,
          });
          denied(await send(future));

          phase = "disable and replay";
          const concurrent = await native("event", { body: eventBytes });
          const race = await Promise.all([send(concurrent), send(concurrent)]);
          expect(race.map((response) => response.status).sort((a, b) => a - b)).toEqual([403, 501]);
          const disable = await admin("POST", "/api/admin/registry/agents/disable", {
            id: nativeEnrollment.agentId,
            disabled: true,
          });
          expect(disable.status).toBe(200);
          denied(await send(await native("event", { body: eventBytes })));
          const enable = await admin("POST", "/api/admin/registry/agents/disable", {
            id: nativeEnrollment.agentId,
            disabled: false,
          });
          expect(enable.status).toBe(200);
          noOperation(await send(await native("event", { body: eventBytes })));

          const disableForRestart = await admin("POST", "/api/admin/registry/agents/disable", {
            id: nativeEnrollment.agentId,
            disabled: true,
          });
          expect(disableForRestart.status).toBe(200);
          denied(await send(await native("event", { body: eventBytes })));
          phase = "restart";
          gateway.child.child.kill("SIGTERM");
          expect((await gateway.child.done).code).toBe(0);
          const reopened = launch(
            gateway.child.child.spawnargs[1],
            ["--state-dir", gateway.stateDir],
            {
              ...gateway.config,
              ...transportEnvironment(gateway.service),
            },
          );
          try {
            await ready(reopened);
            denied(await send(concurrent));
            denied(await send(await native("event", { body: eventBytes })));
            const enableAfterRestart = await admin("POST", "/api/admin/registry/agents/disable", {
              id: nativeEnrollment.agentId,
              disabled: false,
            });
            expect(enableAfterRestart.status).toBe(200);
            denied(await send(concurrent));
            noOperation(await send(await native("event", { body: eventBytes })));
            expect((await gateway.request(assertion).done).status).toBe(200);
            phase = "stalled event after restart";
            const stalled = await native("event", { body: eventBytes });
            const stalledResult = await stalledEdgeRequest({ port, ca, ...stalled });
            expect(stalledResult.termination, "gateway ends stalled request").toBe(
              "upstream-close",
            );
            expect(
              stalledResult.elapsed >= 4500 && stalledResult.elapsed < 6500,
              "upstream deadline",
            ).toBe(true);
            expect(stalledResult.status !== 101 && stalledResult.status !== 501).toBe(true);
            noOperation(await send(stalled));
          } finally {
            reopened.child.kill("SIGTERM");
            await stop(reopened);
          }
        },
        { ...options, configured: true, configuration: { GATEWAY_AGENT_ORIGIN: origin } },
      );
    } finally {
      if (edge) await closeAgentEdge(edge);
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 60000);
}
