import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { independentPeer } from "./fixtures/host-tunnel-peer.ts";
import type { PeerConnection } from "./fixtures/host-tunnel-peer.ts";
import { hostTlsMaterial } from "./fixtures/host-tunnel-tls.ts";
import { syntheticHostCredential } from "./fixtures/host-tunnel-identity.ts";
import { hostKit, proxySecret, ready } from "./fixtures/host-tunnel-scenarios.ts";
import { record, until } from "./fixtures/host-tunnel-process.ts";
import {
  observationClient,
  result,
  rootURI,
  assertPacing,
  assertPending,
  assertPartial,
} from "./fixtures/host-observation-peer.ts";
import { wireObserver } from "./fixtures/host-tunnel-observer.ts";
import type { WireConnection } from "./fixtures/host-tunnel-observer.ts";

test("independent signed peer controls correlate over 128 replies and retain unsupported execution", async () => {
  const identity = await syntheticHostCredential();
  const material = hostTlsMaterial();
  const connections: PeerConnection[] = [];
  const peer = await independentPeer(material, identity.certificatePem, proxySecret, (connection) =>
    connections.push(connection),
  );
  const kit = hostKit(identity, peer.port, material.ca);
  try {
    const host = kit.launch("cli");
    await until(() => connections.length === 1, "signed independent control socket");
    const connection = connections[0];
    assert.ok(connection);
    const client = observationClient(connection);
    await client.heartbeat();
    assert.equal(
      result(
        await client.request("initialize", {
          channel: rootURI,
          clientId: "fixture-controls",
          protocolVersions: ["0.3.0"],
          initialSubscriptions: [rootURI],
        }),
      ).protocolVersion,
      "0.3.0",
    );
    await ready(host);
    for (const method of ["dispatchAction", "createSession", "authenticate", "createChat"]) {
      const response = await client.request(method, { channel: rootURI });
      assert.ok(record(response) && record(response.error));
      assert.equal(response.error.code, -32601);
    }
    for (let index = 0; index < 130; index++) await client.heartbeat();
    assert.equal(connection.replies.length, 136);
    assert.equal(new Set(connection.replies.map((reply) => reply.id)).size, 136);
    assertPacing(client.sent, "client send");
    assert.deepEqual(peer.errors, []);
    peer.disable();
    await until(() => host.output().includes("paused reason=access-revoked"), "control revocation");
  } finally {
    try {
      await kit.close();
    } finally {
      await peer.close();
    }
  }
}, 15000);

test("passive wire control decodes fragmented delivery of a frame above 64 KiB and rejects overflow", () => {
  const connection: WireConnection = { request: "", status: 0, sent: [], received: [], closes: [] };
  const observe = wireObserver(connection, false);
  const text = JSON.stringify({
    jsonrpc: "2.0",
    id: "large",
    result: { synthetic: "x".repeat(70000) },
  });
  const body = Buffer.from(text);
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(body.length), 2);
  observe(Buffer.from("HTTP/1.1 101 Switching Protocols\r\n\r\n"));
  observe(header.subarray(0, 5));
  observe(Buffer.concat([header.subarray(5), body.subarray(0, 111)]));
  assert.equal(connection.sent.length, 0);
  observe(body.subarray(111));
  assert.equal(connection.sent.length, 1);
  assert.equal(connection.sent[0].id, "large");
  const oversized = Buffer.from(header);
  oversized.writeBigUInt64BE(1048577n, 2);
  assert.throws(() => observe(oversized), /One MiB frame bound/);
});

test("independent observation assertions reject missing partial and misidentified pending input", () => {
  assert.throws(() => assertPartial({}), /Assertion/);
  assert.throws(
    () =>
      assertPending({
        inputNeeded: [
          {
            kind: "chatInput",
            id: "pending-0",
            chat: "ahp-chat:/wrong",
            request: { id: "question-0" },
          },
        ],
      }),
    /Assertion/,
  );
  assert.throws(
    () =>
      assertPacing(
        Array.from({ length: 91 }, (_, index) => ({
          at: index,
          bytes: 1,
          message: { method: "action" },
        })),
        "negative fixture",
      ),
    /sliding second/,
  );
});

test("ordered-action control detects a dropped delta instead of trusting a terminal snapshot", async () => {
  const { assertOrderedDeltas } = await import("./fixtures/host-observation-peer.ts");
  const base = {
    jsonrpc: "2.0",
    id: "snapshot",
    result: {
      snapshot: {
        resource: "ahp-chat:/owned-0-work",
        fromSeq: 1,
        state: {
          activeTurn: { id: "owned-turn", responseParts: [{ id: "output", content: "partial:" }] },
        },
      },
    },
  };
  const delta = (progress: number, sequence: number) => ({
    method: "action",
    params: {
      channel: "ahp-chat:/owned-0-work",
      serverSeq: sequence,
      action: { type: "chat/delta", content: `${progress},` },
    },
  });
  assert.doesNotThrow(() => assertOrderedDeltas([base, delta(5, 3), delta(10, 8)]));
  assert.throws(() => assertOrderedDeltas([base, delta(10, 3)]), /contiguous and ordered/);
});

test("cleanup control retains the primary failure and runs every cleanup", async () => {
  const { settleHostFixtures } = await import("./fixtures/host-tunnel-process.ts");
  let closed = 0;
  await assert.rejects(
    settleHostFixtures(
      [new Error("primary assertion")],
      [
        async () => {
          closed++;
          throw new Error("first cleanup");
        },
        async () => {
          closed++;
        },
      ],
    ),
    (error: unknown) =>
      error instanceof AggregateError &&
      error.errors.length === 2 &&
      error.message.includes("primary assertion") &&
      error.message.includes("first cleanup"),
  );
  assert.equal(closed, 2);
});

test("resume close exception requires exact phase, code, direction and a distinct authenticated fallback", async () => {
  const { assertGatewayCloses, assertFreshFallback } =
    await import("./fixtures/host-observation-recovery.ts");
  const rejected: WireConnection = {
    request: `;nonce="${"a".repeat(43)}"`,
    status: 101,
    sent: [{ id: 1, method: "reconnect" }],
    received: [{ id: 1, error: { code: -32600 } }],
    closes: [1011, 1011],
    closeFrames: [
      { code: 1011, direction: "sent", sent: 1, received: 1 },
      { code: 1011, direction: "received", sent: 1, received: 1 },
    ],
  };
  const fresh: WireConnection = {
    request: `;nonce="${"b".repeat(43)}"`,
    status: 101,
    sent: [{ id: 1, method: "initialize" }],
    received: [{ id: 1, result: { protocolVersion: "0.3.0" } }],
    closes: [],
  };
  assert.doesNotThrow(() => assertFreshFallback(rejected, fresh));
  assert.throws(() => assertGatewayCloses(rejected), /No overload/);
  for (const changed of [
    { sent: [{ id: 1, method: "initialize" }] },
    { received: [{ id: 2, error: { code: -32600 } }] },
    { received: [{ id: 1, error: { code: -32603 } }] },
    { closes: [1002, 1002] },
    { closeFrames: [{ code: 1011, direction: "received" as const, sent: 1, received: 1 }] },
    { closeFrames: [{ code: 1011, direction: "sent" as const, sent: 1, received: 0 }] },
    { sent: [...rejected.sent, { id: 2, method: "listSessions" }] },
  ])
    assert.throws(() => assertFreshFallback({ ...rejected, ...changed }, fresh));
  assert.throws(() => assertFreshFallback(rejected, { ...fresh, request: rejected.request }));
  assert.throws(() => assertFreshFallback(rejected, { ...fresh, closes: [1011] }));
});

test("offline pending control rejects progress 451 even before completion", async () => {
  const { assertOfflinePending } = await import("./fixtures/host-observation-recovery.ts");
  assert.throws(
    () =>
      assertOfflinePending({ progress: 451, completions: 0, pending: 0, observedAt: "200" }, 100n),
    /before resolution/,
  );
});

test("offline pending control rejects pre-disconnect evidence delivered by delayed IPC", async () => {
  const { assertOfflinePending } = await import("./fixtures/host-observation-recovery.ts");
  // A tick-440 observation can arrive after disconnect even though resolution already occurred.
  assert.throws(
    () =>
      assertOfflinePending({ progress: 440, completions: 0, pending: 1, observedAt: "90" }, 100n),
    /observed after disconnect/,
  );
});

test("offline pending controls require actual pending state and reject early wire removal", async () => {
  const { assertOfflinePending, pendingObservation, assertNoEarlyRemoval } =
    await import("./fixtures/host-observation-recovery.ts");
  const pending = { progress: 320, completions: 0, pending: 1, observedAt: "200" };
  assert.doesNotThrow(() => assertOfflinePending(pendingObservation(pending), 100n));
  assert.throws(() => assertOfflinePending({ ...pending, pending: 0 }, 100n), /still has pending/);
  assert.throws(
    () => assertOfflinePending({ ...pending, progress: 450 }, 100n),
    /before resolution/,
  );
  assert.throws(() => assertOfflinePending(pending, 200n), /observed after disconnect/);
  assert.throws(() => pendingObservation({ ...pending, observedAt: 200 }));
  assert.throws(() => pendingObservation({ ...pending, pending: "1" }));
  assert.doesNotThrow(() =>
    assertNoEarlyRemoval([
      {
        method: "action",
        params: {
          action: { type: "chat/delta" },
        },
      },
    ]),
  );
  assert.throws(
    () =>
      assertNoEarlyRemoval([
        {
          method: "action",
          params: {
            action: { type: "session/inputNeededRemoved" },
          },
        },
      ]),
    /No input removal/,
  );
});
