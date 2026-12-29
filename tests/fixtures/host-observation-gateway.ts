import { queueCheckpoint, queueMeasurementPreload } from "./queue-measurement-client.ts";
import type { QueueCheckpoint } from "./queue-measurement-client.ts";
import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { chatURI, sessionURI } from "./host-observation-job.ts";
import {
  assertPartial,
  assertPending,
  assertPacing,
  assertOrderedDeltas,
  snapshotState,
} from "./host-observation-peer.ts";
import { assertGatewayCloses, assertFreshFallback } from "./host-observation-recovery.ts";
import { job, progresses, ready } from "./host-tunnel-scenarios.ts";
import type { GatewayHostHarness } from "./host-tunnel-scenarios.ts";
import type { WireConnection } from "./host-tunnel-observer.ts";
import { record, until } from "./host-tunnel-process.ts";

export type GatewayObservationHarness = GatewayHostHarness & {
  connections: WireConnection[];
  queueCheckpoint?: QueueCheckpoint;
};
export type GatewayObservationOptions = {
  ownedBundle?: string;
  hostBundle?: string;
  withGateway(
    run: (harness: GatewayObservationHarness) => Promise<void>,
    measureQueues?: boolean,
  ): Promise<void>;
};
function current(harness: GatewayObservationHarness): WireConnection {
  const connection = harness.connections.filter((value) => value.status === 101).at(-1);
  assert.ok(connection);
  return connection;
}
function snapshot(connection: WireConnection, channel: string): unknown {
  for (const reply of connection.received) {
    if (!record(reply.result)) continue;
    if (record(reply.result.snapshot) && reply.result.snapshot.resource === channel)
      return reply.result.snapshot;
    if (Array.isArray(reply.result.snapshots)) {
      const found: unknown = reply.result.snapshots.find(
        (value: unknown) => record(value) && value.resource === channel,
      );
      if (found) return found;
    }
  }
  return undefined;
}
async function observed(harness: GatewayObservationHarness): Promise<WireConnection> {
  const connection = current(harness);
  await until(
    () => snapshot(connection, chatURI(0)) !== undefined,
    "Actual gateway discovers non-default work automatically",
  );
  const session = snapshotState(snapshot(connection, sessionURI(0)), sessionURI(0));
  assert.equal(session.status, 1);
  assert.equal(session.defaultChat, chatURI(0, "idle"));
  assertPending(session);
  assertPartial(snapshotState(snapshot(connection, chatURI(0)), chatURI(0)));
  const sessionRequest = connection.sent.findIndex(
    (value) =>
      value.method === "subscribe" &&
      record(value.params) &&
      value.params.channel === sessionURI(0),
  );
  const chatRequest = connection.sent.findIndex(
    (value) =>
      value.method === "subscribe" && record(value.params) && value.params.channel === chatURI(0),
  );
  if (chatRequest >= 0 && !connection.sent.some((value) => value.method === "reconnect"))
    assert.ok(sessionRequest >= 0 && sessionRequest < chatRequest, "Session before chat");
  return connection;
}
function action(connection: WireConnection, type: string): boolean {
  return connection.received.some(
    (value) =>
      value.method === "action" &&
      record(value.params) &&
      record(value.params.action) &&
      value.params.action.type === type,
  );
}
function wireChecks(connection: WireConnection, rejectedResume = false): void {
  assertOrderedDeltas(connection.received);
  const heartbeatIds = new Set(
    connection.sent.filter((message) => message.method === "ping").map((message) => message.id),
  );
  for (const direction of ["sent", "received"] as const) {
    const times = connection.timing?.[direction];
    assert.ok(times);
    assert.equal(times.length, connection[direction].length);
    assertPacing(
      connection[direction].map((message, index) => ({
        message,
        at: times[index],
        bytes: Buffer.byteLength(JSON.stringify(message)),
      })),
      `gateway ${direction}`,
      heartbeatIds,
    );
  }
  assert.ok(
    connection.sent.every((message) =>
      ["initialize", "reconnect", "listSessions", "subscribe", "unsubscribe", "ping"].includes(
        String(message.method),
      ),
    ),
    "No remote execution",
  );
  const sequences = connection.received.flatMap((message) =>
    message.method === "action" &&
    record(message.params) &&
    typeof message.params.serverSeq === "number"
      ? [message.params.serverSeq]
      : [],
  );
  assert.ok(
    sequences.every((value, index) => index === 0 || value > sequences[index - 1]),
    "Ordered production actions",
  );
  assertGatewayCloses(connection, rejectedResume);
}
function assertTerminalDemand(connection: WireConnection, subscriptions: readonly string[]): void {
  const actions = connection.received.flatMap((message) =>
    message.method === "action" && record(message.params) && record(message.params.action)
      ? [message.params]
      : [],
  );
  for (const channel of subscriptions) {
    if (channel.startsWith("ahp-chat:/")) {
      assert.equal(
        actions.filter(
          (event) =>
            event.channel === channel &&
            record(event.action) &&
            event.action.type === "chat/turnComplete" &&
            event.action.turnId === "owned-turn",
        ).length,
        1,
        "Every recovered active chat completes exactly once on wire",
      );
    } else if (channel.startsWith("ahp-session:/")) {
      assert.equal(
        actions.filter(
          (event) =>
            event.channel === channel &&
            record(event.action) &&
            event.action.type === "session/inputNeededRemoved",
        ).length,
        1,
        "Every recovered session resolves its pending input",
      );
      const updates = connection.received.filter(
        (message) =>
          message.method === "root/sessionSummaryChanged" &&
          record(message.params) &&
          message.params.session === channel,
      );
      const latest = updates.at(-1)?.params;
      assert.ok(record(latest) && record(latest.changes) && Array.isArray(latest.changes.chats));
      assert.ok(
        latest.changes.chats.every((chat: unknown) => record(chat) && chat.status === 1),
        "Terminal compact metadata is genuinely idle",
      );
    }
  }
  assert.ok(
    !connection.received.some((message) => message.method === "root/sessionRemoved"),
    "Terminal cleanup does not use artificial catalogue deletion",
  );
}
// Caller supplies its actual launcher/accepted entry. No substitute gateway or
// protocol reducer is used here, and all assertions come from passive wire + IPC.
export function registerHostGatewayObservationAcceptance(options: GatewayObservationOptions): void {
  for (const mode of ["compact", "unknown", "missing"] as const) {
    test(
      `actual gateway ${mode}: partial/pending recovery, restart, terminal and replacement`,
      () =>
        options.withGateway(async (harness) => {
          assert.ok(
            !options.hostBundle || options.ownedBundle,
            "Artifact acceptance requires the bundled owned fixture",
          );
          const owner = harness.kit.launch("owned", options.ownedBundle, {}, [
            harness.kit.stateDir,
            mode,
          ]);
          await ready(owner);
          await harness.authenticated(1);
          const firstJob = job(owner);
          const first = await observed(harness);
          const initialText = assertPartial(snapshotState(snapshot(first, chatURI(0)), chatURI(0)));
          await harness.sever();
          await progresses(owner, "real gateway socket loss");
          await ready(owner, 2);
          await harness.authenticated(2);
          const recovered = await observed(harness);
          assert.equal(
            recovered.sent.find((value) =>
              ["initialize", "reconnect"].includes(String(value.method)),
            )?.method,
            "reconnect",
          );
          assert.ok(
            assertPartial(snapshotState(snapshot(recovered, chatURI(0)), chatURI(0))).startsWith(
              initialText,
            ),
          );
          await harness.stopGateway();
          await progresses(owner, "real gateway stopped");
          await harness.startGateway();
          await ready(owner, 3);
          await harness.authenticated(3);
          const restarted = await observed(harness);
          assert.equal(
            restarted.sent.find((value) =>
              ["initialize", "reconnect"].includes(String(value.method)),
            )?.method,
            "initialize",
            "Gateway cache loss takes fresh path",
          );
          await until(
            () =>
              job(owner).completions === 1 &&
              action(restarted, "chat/turnComplete") &&
              action(restarted, "session/inputNeededRemoved"),
            "Actual terminal and resolved input reach restarted gateway",
            15000,
          );
          assert.equal(job(owner).jobId, firstJob.jobId);
          assert.equal(job(owner).starts, 1);
          assert.equal(job(owner).progress, 600);
          // A replacement CLI has an empty new source; the prior process remains
          // the sole owner of its completed job and cannot reconnect itself.
          const beforeReplacement = harness.connections.length;
          const replacement = harness.kit.launch("cli", options.hostBundle);
          await ready(replacement);
          await until(
            () => owner.output().includes("paused reason=superseded"),
            "Replacement retires prior observation",
          );
          // New source rejects retained resume, then the actual gateway retries fresh.
          await until(
            () => current(harness).sent.some((value) => value.method === "listSessions"),
            "Replacement fresh discovery",
          );
          const replacementWire = current(harness);
          await until(
            () =>
              replacementWire.sent.some(
                (request) =>
                  request.method === "listSessions" &&
                  replacementWire.received.some(
                    (reply) =>
                      reply.id === request.id &&
                      record(reply.result) &&
                      Array.isArray(reply.result.items) &&
                      reply.result.items.length === 0,
                  ),
              ),
            "Replacement cannot resurrect old runtime state",
          );
          await harness.authenticated(4);
          const replacementWires = harness.connections
            .slice(beforeReplacement)
            .filter((wire) => wire.status === 101);
          assert.equal(
            replacementWires.length,
            2,
            "Exactly one rejected resume then one fresh handshake",
          );
          const rejectedResume = replacementWires[0];
          assert.equal(replacementWires[1], replacementWire);
          assertFreshFallback(rejectedResume, replacementWire);
          await harness.pingObserved();
          await harness.disableCurrent();
          await until(
            () => replacement.output().includes("paused reason=access-revoked"),
            "Committed replacement revocation",
          );
          assert.equal(job(owner).completions, 1);
          for (const connection of harness.connections.filter((value) => value.status === 101))
            wireChecks(connection, connection === rejectedResume);
        }),
      50000,
    );
  }
  test(
    "actual gateway 128 subscriptions: cold, recovery, terminal detach and heartbeat",
    () =>
      options.withGateway(async (harness) => {
        assert.ok(
          !options.hostBundle || options.ownedBundle,
          "Artifact acceptance requires the bundled owned fixture",
        );
        const owner = harness.kit.launch(
          "owned",
          options.ownedBundle,
          {},
          [harness.kit.stateDir, "capacity"],
          [queueMeasurementPreload],
        );
        const hostQueue = queueCheckpoint(owner, "host");
        assert.ok(harness.queueCheckpoint, "Production gateway measurement enabled");
        const gatewayQueue = harness.queueCheckpoint;
        await ready(owner);
        await harness.authenticated(1);
        const first = await observed(harness);
        await until(
          () => first.sent.filter((value) => value.method === "subscribe").length >= 127,
          "127 non-root subscriptions",
          10000,
        );
        const requests = first.sent.filter((value) => value.method === "subscribe");
        assert.equal(requests.length, 127);
        await until(
          () =>
            requests.every((request) =>
              first.received.some(
                (reply) =>
                  reply.id === request.id && record(reply.result) && record(reply.result.snapshot),
              ),
            ),
          "All 128 subscriptions established",
        );
        await Promise.all([hostQueue("cold"), gatewayQueue("cold")]);
        await harness.sever();
        await progresses(owner, "128-subscription outage");
        await ready(owner, 2);
        const recovered = current(harness);
        const request = recovered.sent.find((value) => value.method === "reconnect");
        assert.ok(request && record(request.params) && Array.isArray(request.params.subscriptions));
        assert.equal(request.params.subscriptions.length, 128);
        assert.ok(
          request.params.subscriptions.every((channel: unknown) => typeof channel === "string"),
        );
        const recoveredSubscriptions: string[] = request.params.subscriptions;
        assert.equal(new Set(recoveredSubscriptions).size, 128);
        await observed(harness);
        assert.ok(job(owner).progress < 450, "Recovery checkpoint precedes terminal detach");
        assert.ok(
          !recovered.sent.some((value) => value.method === "unsubscribe"),
          "No detach before phase checkpoint",
        );
        await Promise.all([hostQueue("recovery"), gatewayQueue("recovery")]);
        assert.ok(
          job(owner).progress < 450,
          "Terminal transition did not cross the queue checkpoint",
        );
        assert.ok(
          !recovered.sent.some((value) => value.method === "unsubscribe"),
          "Detach did not cross the queue checkpoint",
        );
        await harness.pingObserved();
        await until(() => job(owner).completions === 1, "capacity job completes once", 15000);
        await until(
          () => {
            const channels = new Set(
              recovered.sent.flatMap((value) =>
                value.method === "unsubscribe" && record(value.params)
                  ? [value.params.channel]
                  : [],
              ),
            );
            return recoveredSubscriptions.every(
              (channel) => channel === "ahp-root://" || channels.has(channel),
            );
          },
          "Terminal cleanup releases all non-root demand",
          10000,
        );
        const detached = recovered.sent.filter((value) => value.method === "unsubscribe");
        assert.equal(detached.length, 127, "Exactly one cleanup for each non-root resource");
        const detachedChannels = new Set(
          detached.map((value) => (record(value.params) ? value.params.channel : undefined)),
        );
        for (const channel of request.params.subscriptions)
          if (channel !== "ahp-root://")
            assert.ok(
              detachedChannels.has(channel),
              "Every recovered non-root subscription released",
            );
        assertTerminalDemand(recovered, recoveredSubscriptions);
        assert.equal(job(owner).starts, 1);
        assert.equal(job(owner).completions, 1);
        assert.ok(!owner.output().includes("paused"));
        wireChecks(first);
        wireChecks(recovered);
        await Promise.all([hostQueue("detach"), gatewayQueue("detach")]);
        await harness.disableCurrent();
      }, true),
    50000,
  );
}
