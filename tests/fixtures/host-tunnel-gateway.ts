import { queueCheckpoint, queueMeasurementPreload } from "./queue-measurement-client.ts";
import type { QueueCheckpoint } from "./queue-measurement-client.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { createServer } from "node:tls";
import { request } from "node:https";
import {
  settings,
  signer,
  keyService,
  transportEnvironment,
  edgeRequest,
} from "./host-tunnel-admin.mjs";
import { wireObserver } from "./host-tunnel-observer.ts";
import type { WireConnection } from "./host-tunnel-observer.ts";
import { openStore } from "../../packages/process-storage/src/index.ts";
import { createHostKeyAndCsr } from "../../apps/agent-host/src/host-identity.ts";
import { hostTlsMaterial as tlsMaterial } from "./host-tunnel-tls.ts";
import { launchHostFixture, record, until, within } from "./host-tunnel-process.ts";
import { hostKit, proxySecret } from "./host-tunnel-scenarios.ts";
import type { GatewayHostHarness, HostKit } from "./host-tunnel-scenarios.ts";

// Runs the actual source launcher (or supplied accepted entry in place). Resource
// preparation happens once in the parent suite, never inside a gateway launch.
export async function prepareHostGatewayResources(directory: string): Promise<string> {
  const file = join(directory, "resources.json");
  const prepare = launchHostFixture(resolve("tests/fixtures/prepare-gateway-resources.ts"), [file]);
  try {
    assert.deepEqual(await within(prepare.done, 30000, "shared UI resources"), {
      code: 0,
      signal: null,
    });
  } finally {
    await prepare.stop();
  }
  return file;
}
export async function realHostGateway(
  resourcesFile: string,
  entry?: string,
  revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  measureQueues = false,
): Promise<
  GatewayHostHarness & {
    kit: HostKit;
    close(): Promise<void>;
    status(): string;
    statuses: number[];
    connections: WireConnection[];
    queueCheckpoint?: QueueCheckpoint;
  }
> {
  const directory = mkdtempSync(join(tmpdir(), "host-tunnel-gateway-"));
  const stateDir = join(directory, "state");
  const config = { ...settings(), GATEWAY_AGENT_ORIGIN: "https://agent.example.test" };
  const key = signer(config);
  const service = await keyService([key.jwk]);
  openStore({ role: "gateway", stateDir, create: true }).close();
  const launchGateway = () =>
    launchHostFixture(
      entry ?? resolve("tests/fixtures/gateway-source-launcher.ts"),
      ["--state-dir", stateDir],
      {
        SOURCE_RESOURCES_FILE: resourcesFile,
        SOURCE_FIXTURE_REVISION: revision,
        ...config,
        ...transportEnvironment(service),
      },
      [
        resolve("tests/fixtures/host-tunnel-gateway-port.ts"),
        ...(measureQueues ? [queueMeasurementPreload] : []),
      ],
    );
  let gateway = launchGateway();
  const connections: WireConnection[] = [];
  const statuses: number[] = [];
  const sockets = new Set<Socket>();
  const material = tlsMaterial();
  let upstreamPort = 0;
  const edge = createServer({ key: material.key, cert: material.ca }, (incoming) => {
    assert.equal(incoming.servername, "agent.example.test");
    const upstream = connect(upstreamPort, "127.0.0.1");
    sockets.add(upstream);
    const connection: WireConnection = {
      request: "",
      status: 0,
      sent: [],
      received: [],
      closes: [],
    };
    connections.push(connection);
    const inspect = wireObserver(connection, false);
    upstream.on("data", (bytes: Buffer) => {
      const previous = connection.status;
      inspect(bytes);
      if (!previous && connection.status) statuses.push(connection.status);
    });
    incoming.on("data", wireObserver(connection, true));
    upstream.once("close", () => {
      sockets.delete(upstream);
      incoming.destroy();
    });
    upstream.on("error", () => incoming.destroy());
    incoming.on("error", () => upstream.destroy());
    incoming.once("close", () => upstream.destroy());
    incoming.pipe(upstream);
    upstream.pipe(incoming);
  });
  edge.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  let kit: HostKit | undefined;
  const close = async (): Promise<void> => {
    try {
      await kit?.close();
    } finally {
      try {
        try {
          await gateway.stop();
          assert.deepEqual(await gateway.done, { code: 0, signal: null }, "Gateway exits cleanly");
        } finally {
          await within(
            new Promise<void>((resolveClose) => {
              edge.close(() => resolveClose());
              for (const socket of sockets) socket.destroy();
            }),
            2500,
            "gateway TLS edge cleanup",
          );
        }
      } finally {
        try {
          await service.close();
        } finally {
          rmSync(directory, { recursive: true, force: true });
        }
      }
    }
  };
  const gatewayReady = async (): Promise<void> => {
    await until(
      () =>
        gateway.messages.some((value) => record(value) && typeof value.fixturePort === "number"),
      "real gateway ephemeral readiness",
    );
    const message = gateway.messages.find(
      (value) => record(value) && typeof value.fixturePort === "number",
    );
    assert.ok(record(message) && typeof message.fixturePort === "number");
    upstreamPort = message.fixturePort;
    const probe = await fetch(`http://127.0.0.1:${upstreamPort}/revision`, {
      signal: AbortSignal.timeout(2000),
    });
    assert.equal(await probe.text(), revision, "Independent baked revision");
  };
  try {
    await gatewayReady();
    await within(
      new Promise<void>((resolveListen, reject) => {
        edge.once("error", reject);
        edge.listen(0, "127.0.0.1", () => {
          edge.off("error", reject);
          resolveListen();
        });
      }),
      2000,
      "TLS edge listen",
    );
    const address = edge.address();
    assert.ok(address && typeof address !== "string");
    const admin = (target: string, body: unknown) =>
      edgeRequest({
        port: address.port,
        ca: material.ca,
        method: "POST",
        target,
        headers: [
          ["Host", config.GATEWAY_ADMIN_HOST],
          ["Cf-Access-Jwt-Assertion", key.assertion()],
          ["Origin", `https://${config.GATEWAY_ADMIN_HOST}`],
          ["Content-Type", "application/json"],
        ],
        body: JSON.stringify(body),
      });
    const issued = await admin("/api/admin/registry/links", {});
    assert.equal(issued.status, 200);
    const link: unknown = JSON.parse(issued.body);
    assert.ok(record(link) && typeof link.url === "string");
    const token = link.url.split("#")[1];
    const hostKey = await createHostKeyAndCsr();
    const enrolled: unknown = await within(
      new Promise<unknown>((resolveResponse, reject) => {
        const outgoing = request(
          {
            host: "127.0.0.1",
            port: address.port,
            servername: "agent.example.test",
            ca: material.ca,
            method: "POST",
            path: "/api/agent/register",
            headers: { Host: "agent.example.test", "Content-Type": "application/json" },
            signal: AbortSignal.timeout(5000),
          },
          (response) => {
            const chunks: Buffer[] = [];
            let size = 0;
            response.on("data", (chunk: Buffer) => {
              size += chunk.length;
              if (size > 16384) response.destroy(new Error("Enrollment response limit"));
              else chunks.push(chunk);
            });
            response.on("error", reject);
            response.on("end", () => {
              try {
                assert.equal(response.statusCode, 201);
                const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
                resolveResponse(value);
              } catch {
                reject(new Error("Real gateway enrollment failed"));
              }
            });
          },
        );
        outgoing.on("error", reject);
        outgoing.end(JSON.stringify({ token, csrPem: hostKey.csrPem }));
      }),
      5500,
      "real registration",
    );
    assert.ok(
      record(enrolled) &&
        typeof enrolled.agentId === "string" &&
        typeof enrolled.certificatePem === "string" &&
        typeof enrolled.issuerCertificatePem === "string",
      "Checked enrollment response",
    );
    const agentId = enrolled.agentId;
    kit = hostKit(
      {
        privateKeyPem: hostKey.privateKeyPem,
        agentId,
        certificatePem: enrolled.certificatePem,
        issuerCertificatePem: enrolled.issuerCertificatePem,
      },
      address.port,
      material.ca,
    );
    const upgrades = () => connections.filter((connection) => connection.status === 101);
    return {
      kit,
      queueCheckpoint: measureQueues ? queueCheckpoint(gateway, "gateway") : undefined,
      close,
      statuses,
      connections,
      status: () => gateway.output(),
      async sever() {
        for (const socket of sockets) socket.destroy();
      },
      async stopGateway() {
        await gateway.stop();
        assert.deepEqual(await gateway.done, { code: 0, signal: null });
      },
      async startGateway() {
        gateway = launchGateway();
        await gatewayReady();
      },
      async disableCurrent() {
        const response = await admin("/api/admin/registry/agents/disable", {
          id: agentId,
          disabled: true,
        });
        assert.equal(response.status, 200, "Authorized committed disable");
        const { DatabaseSync } = await import("node:sqlite");
        const observer = new DatabaseSync(join(stateDir, "state.sqlite"), { readOnly: true });
        try {
          const row: unknown = observer
            .prepare("SELECT disabled FROM agents WHERE id = ?")
            .get(agentId);
          assert.ok(record(row) && row.disabled === 1, "Durable disable observed separately");
        } finally {
          observer.close();
        }
        await until(() => upgrades().at(-1)?.closes.includes(4003) === true, "Wire revocation");
      },
      async pingObserved() {
        const connection = upgrades().at(-1);
        assert.ok(connection);
        await until(
          () =>
            connection.sent.some(
              (message) =>
                message.method === "ping" &&
                record(message.params) &&
                message.params.channel === "ahp-root://" &&
                connection.received.some(
                  (reply) => reply.id === message.id && reply.result === null,
                ),
            ),
          "Independently correlated standard ping",
          25000,
        );
      },
      async authenticated(count: number) {
        await until(
          () =>
            upgrades().filter((connection) =>
              connection.sent.some(
                (request) =>
                  ["initialize", "reconnect"].includes(String(request.method)) &&
                  connection.received.some(
                    (reply) => reply.id === request.id && record(reply.result),
                  ),
              ),
            ).length >= count,
          "Fresh accepted ready connection",
        );
        const current = upgrades();
        assert.ok(
          current.length >= count && current.length <= count + 1,
          "At most one rejected-resume fallback",
        );
        const proofs = current.map(
          (connection) => /;nonce="([A-Za-z0-9_-]{43})"/.exec(connection.request)?.[1],
        );
        assert.ok(proofs.every((proof) => typeof proof === "string"));
        assert.equal(
          new Set(proofs).size,
          current.length,
          "Fresh proof on every admitted connection",
        );
        if (count === 4)
          assert.ok(current[2].closes.includes(4001), "Replacement observed on old wire");
        for (const connection of current) {
          assert.match(connection.request, /^GET \/api\/agent\/tunnel HTTP\/1.1/);
          assert.match(connection.request, /host: agent\.example\.test\r/i);
          assert.ok(
            connection.request.toLowerCase().includes(`cf-access-client-secret: ${proxySecret}`),
          );
          await until(
            () =>
              connection.sent.some(
                (message) =>
                  ["initialize", "reconnect"].includes(String(message.method)) &&
                  connection.received.some(
                    (reply) =>
                      reply.id === message.id && (record(reply.result) || record(reply.error)),
                  ),
              ),
            "Independent correlated handshake",
          );
          for (const message of connection.sent) {
            assert.ok(
              [
                "initialize",
                "reconnect",
                "listSessions",
                "subscribe",
                "unsubscribe",
                "ping",
              ].includes(String(message.method)),
              "Observation-only gateway traffic",
            );
          }
          const handshake = connection.sent.find((message) =>
            ["initialize", "reconnect"].includes(String(message.method)),
          );
          assert.ok(handshake);
          const reply = connection.received.find((reply) => reply.id === handshake.id);
          if (record(reply?.error)) {
            assert.equal(handshake.method, "reconnect");
            assert.equal(reply.error.code, -32600, "Only unavailable resume may fall back");
            continue;
          }
          const result = reply?.result;
          assert.ok(record(result));
          if (handshake.method === "initialize") assert.equal(result.protocolVersion, "0.3.0");
          else assert.equal(result.type, "snapshot");
          assert.ok(Array.isArray(result.snapshots));
          const root: unknown = result.snapshots.find(
            (value: unknown) => record(value) && value.resource === "ahp-root://",
          );
          assert.ok(record(root) && record(root.state) && Array.isArray(root.state.agents));
        }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
