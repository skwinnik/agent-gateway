import { queueCheckpoint, queueMeasurementPreload } from "./queue-measurement-client.ts";
import type { QueueCheckpoint } from "./queue-measurement-client.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, realpathSync } from "node:fs";
import { join, resolve, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { openStore } from "../../packages/process-storage/src/index.ts";
import {
  settings,
  signer,
  keyService,
  transportEnvironment,
  edgeRequest,
} from "./host-tunnel-admin.mjs";
import { launchHostFixture } from "./host-tunnel-process.ts";
import { nativeKey, tlsMaterial } from "./tunnel-credentials.ts";
import { agentRequestEdge, listenAgentEdge, closeAgentEdge } from "./tunnel-tls.ts";
import { NativePeer, object, until, within } from "./tunnel-native-peer.ts";
import type { NativePeerOptions } from "./tunnel-native-peer.ts";
import { nativeObservationHeaders } from "./native-observation-signing.ts";
import type { NativeIdentity } from "./native-observation-signing.ts";

export type NativeGatewayOptions = {
  entry?: string;
  revision?: string;
  resourcesFile?: string;
  measureQueues?: boolean;
};
export type NativeGateway = {
  queueCheckpoint?: QueueCheckpoint;
  enroll(): Promise<NativeIdentity>;
  dial(identity: NativeIdentity, options?: Partial<NativePeerOptions>): NativePeer;
  disable(identity: NativeIdentity, disabled?: boolean): Promise<void>;
  close(): Promise<void>;
};
// Actual source/bundle/package entry runs in place. Only listen(8080) is redirected
// by the existing preload to listen(0); no internal observation API is installed.
export async function nativeObservationGateway(
  options: NativeGatewayOptions,
): Promise<NativeGateway> {
  assert.ok(
    options.entry || options.resourcesFile,
    "Source acceptance requires prepared shared UI resources",
  );
  if (options.entry) {
    assert.ok(isAbsolute(options.entry), "Actual artifact entry must be absolute");
    assert.equal(realpathSync(options.entry), options.entry, "Actual accepted entry, not an alias");
    assert.ok(
      options.revision && /^[a-f0-9]{40}$/.test(options.revision),
      "Actual artifact revision required",
    );
  }
  const material = tlsMaterial();
  const directory = mkdtempSync(join(tmpdir(), "native-observation-"));
  const config = { ...settings(), GATEWAY_AGENT_ORIGIN: "https://agent.example.test" };
  const key = signer(config);
  const service = await keyService([key.jwk]);
  const stateDir = join(directory, "state");
  openStore({ role: "gateway", stateDir, create: true }).close();
  const gateway = launchHostFixture(
    options.entry ?? resolve("tests/fixtures/gateway-source-launcher.ts"),
    ["--state-dir", stateDir],
    {
      ...config,
      ...transportEnvironment(service),
      SOURCE_RESOURCES_FILE: options.resourcesFile ?? "",
      SOURCE_FIXTURE_REVISION: options.revision ?? "a".repeat(40),
    },
    [
      resolve("tests/fixtures/host-tunnel-gateway-port.ts"),
      ...(options.measureQueues ? [queueMeasurementPreload] : []),
    ],
  );
  let upstreamPort = 0;
  const edge = agentRequestEdge(material.key, material.ca, () => upstreamPort);
  const peers: NativePeer[] = [];
  const close = async (): Promise<void> => {
    try {
      await Promise.all(peers.map((peer) => peer.dispose()));
    } finally {
      try {
        await gateway.stop();
      } finally {
        try {
          const cleanup = await Promise.allSettled([closeAgentEdge(edge), service.close()]);
          assert.ok(
            cleanup.every((result) => result.status === "fulfilled"),
            "All native infrastructure cleaned up",
          );
        } finally {
          rmSync(directory, { recursive: true, force: true });
        }
      }
    }
    assert.deepEqual(await gateway.done, { code: 0, signal: null });
    assert.equal(
      gateway.output().replace(/^\(node:\d+\) ExperimentalWarning: SQLite.*\n\(Use .*\n/gm, ""),
      "",
      "Neutral gateway output",
    );
    for (const peer of peers) peer.check();
  };
  try {
    await until(
      () => gateway.messages.some((value) => object(value).fixturePort !== undefined),
      6000,
      "Ephemeral gateway readiness",
    );
    const ready = gateway.messages
      .map(object)
      .find((value) => typeof value.fixturePort === "number");
    assert.ok(ready && typeof ready.fixturePort === "number");
    upstreamPort = ready.fixturePort;
    assert.notEqual(upstreamPort, 8080);
    const revision = await fetch(`http://127.0.0.1:${upstreamPort}/revision`, {
      signal: AbortSignal.timeout(2000),
    });
    assert.equal(
      await revision.text(),
      options.revision ?? "a".repeat(40),
      "Actual entry revision",
    );
    const port = await listenAgentEdge(edge);
    const admin = async (
      target: string,
      body: unknown,
    ): Promise<{ status: number; body: string }> =>
      await within(
        edgeRequest({
          port,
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
        }),
        5500,
        "Native admin deadline",
      );
    return {
      close,
      queueCheckpoint: options.measureQueues ? queueCheckpoint(gateway, "gateway") : undefined,
      async enroll() {
        const native = nativeKey();
        const issued = await admin("/api/admin/registry/links", {});
        assert.equal(issued.status, 200);
        const link = object(JSON.parse(issued.body));
        assert.equal(typeof link.url, "string");
        assert.ok(typeof link.url === "string");
        const response = await edgeRequest({
          port,
          ca: material.ca,
          method: "POST",
          target: "/api/agent/register",
          headers: [
            ["Host", "agent.example.test"],
            ["Content-Type", "application/json"],
          ],
          body: JSON.stringify({ token: link.url.split("#")[1], csrPem: native.csrPem }),
        });
        assert.equal(response.status, 201);
        const enrolled = object(JSON.parse(response.body));
        assert.ok(
          typeof enrolled.agentId === "string" && typeof enrolled.certificatePem === "string",
        );
        return { ...native, agentId: enrolled.agentId, certificatePem: enrolled.certificatePem };
      },
      dial(identity, extra = {}) {
        const peer = new NativePeer({
          port,
          ca: material.ca,
          headers: nativeObservationHeaders(identity),
          ...extra,
        });
        peers.push(peer);
        return peer;
      },
      async disable(identity, disabled = true) {
        assert.equal(
          (await admin("/api/admin/registry/agents/disable", { id: identity.agentId, disabled }))
            .status,
          200,
        );
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
