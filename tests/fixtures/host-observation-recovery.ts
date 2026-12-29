import assert from "node:assert/strict";
import type { WireConnection } from "./host-tunnel-observer.ts";
import { pendingResolutionTick } from "./host-observation-job.ts";
import { record } from "./host-tunnel-process.ts";

export function assertGatewayCloses(connection: WireConnection, rejectedResume = false): void {
  if (!rejectedResume) {
    assert.ok(
      connection.closes.every((code) => [1000, 1001, 4001, 4003].includes(code)),
      "No overload/protocol close",
    );
    return;
  }
  assert.equal(connection.status, 101);
  assert.equal(connection.sent.length, 1, "Rejected wire sends only reconnect");
  const request = connection.sent[0];
  assert.equal(request.method, "reconnect");
  assert.equal(connection.received.length, 1, "Rejected wire receives only its error");
  const reply = connection.received[0];
  assert.equal(reply.id, request.id);
  assert.ok(record(reply.error));
  assert.equal(reply.error.code, -32600, "Unavailable source resume");
  assert.deepEqual(connection.closes, [1011, 1011], "One transient close and its echo");
  assert.deepEqual(
    connection.closeFrames,
    [
      { code: 1011, direction: "sent", sent: 1, received: 1 },
      { code: 1011, direction: "received", sent: 1, received: 1 },
    ],
    "Gateway initiates transient close after rejected resume; Host echoes it",
  );
}

export function assertFreshFallback(rejected: WireConnection, fresh: WireConnection): void {
  assertGatewayCloses(rejected, true);
  assert.notEqual(fresh, rejected, "Fallback uses a distinct transport");
  assert.equal(fresh.status, 101);
  const nonce = (connection: WireConnection): string => {
    const proof = /;nonce="([A-Za-z0-9_-]{43})"/.exec(connection.request)?.[1];
    assert.ok(proof, "Authenticated wire has a signed nonce");
    return proof;
  };
  assert.notEqual(nonce(rejected), nonce(fresh), "Fallback authenticates with a fresh proof");
  const handshakes = fresh.sent.filter((v) =>
    ["initialize", "reconnect"].includes(String(v.method)),
  );
  assert.equal(handshakes.length, 1);
  const handshake = handshakes[0];
  assert.equal(handshake.method, "initialize");
  const reply = fresh.received.find((v) => v.id === handshake.id);
  assert.ok(record(reply?.result));
  assert.equal(reply.result.protocolVersion, "0.3.0");
  assertGatewayCloses(fresh);
}

export type OfflinePendingObservation = {
  progress: number;
  completions: number;
  pending: number;
  observedAt: string;
};

export function assertOfflinePending(
  observation: OfflinePendingObservation,
  disconnectedAt: bigint,
): void {
  assert.ok(observation.progress < pendingResolutionTick, "Owner tick must be before resolution");
  assert.equal(observation.pending, 1, "Independent source still has pending input");
  assert.equal(observation.completions, 0, "Work is still live");
  assert.ok(
    BigInt(observation.observedAt) > disconnectedAt,
    "Owner state observed after disconnect",
  );
}

export function pendingObservation(value: unknown): OfflinePendingObservation {
  assert.ok(record(value), "Owner phase observation object");
  const { progress, completions, pending, observedAt } = value;
  assert.ok(typeof progress === "number" && Number.isSafeInteger(progress) && progress >= 0);
  assert.ok(
    typeof completions === "number" && Number.isSafeInteger(completions) && completions >= 0,
  );
  assert.ok(typeof pending === "number" && Number.isSafeInteger(pending) && pending >= 0);
  assert.ok(typeof observedAt === "string" && /^[0-9]+$/.test(observedAt));
  return { progress, completions, pending, observedAt };
}

export function assertNoEarlyRemoval(messages: readonly Record<string, unknown>[]): void {
  assert.ok(
    !messages.some(
      (message) =>
        message.method === "action" &&
        record(message.params) &&
        record(message.params.action) &&
        message.params.action.type === "session/inputNeededRemoved",
    ),
    "No input removal may reach a peer before the offline boundary",
  );
}
