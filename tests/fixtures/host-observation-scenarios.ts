import { queueCheckpoint, queueMeasurementPreload } from "./queue-measurement-client.ts";
import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { independentPeer } from "./host-tunnel-peer.ts";
import type { PeerConnection } from "./host-tunnel-peer.ts";
import { syntheticHostCredential } from "./host-tunnel-identity.ts";
import { hostTlsMaterial } from "./host-tunnel-tls.ts";
import { hostKit, job, progresses, proxySecret, ready } from "./host-tunnel-scenarios.ts";
import { record, until, settleHostFixtures } from "./host-tunnel-process.ts";
import { sessionURI, chatURI } from "./host-observation-job.ts";
import {
  assertOfflinePending,
  pendingObservation,
  assertNoEarlyRemoval,
} from "./host-observation-recovery.ts";
import type { JobMode } from "./host-observation-job.ts";
import {
  observationClient,
  result,
  snapshots,
  snapshotState,
  assertPartial,
  assertPending,
  assertPacing,
  assertOrderedDeltas,
  rootURI,
} from "./host-observation-peer.ts";
import type { ObservationClient } from "./host-observation-peer.ts";

export type OwnedObservationOptions = { ownedBundle?: string; hostBundle?: string };
async function initialize(client: ObservationClient, clientId: string): Promise<void> {
  const reply = result(
    await client.request("initialize", {
      channel: rootURI,
      clientId,
      protocolVersions: ["0.3.0"],
      initialSubscriptions: [rootURI],
    }),
  );
  assert.equal(reply.protocolVersion, "0.3.0");
  assert.ok(
    typeof reply.serverSeq === "number" && reply.serverSeq > 0,
    "Actual process source is populated",
  );
}
async function subscribe(
  client: ObservationClient,
  channel: string,
): Promise<Record<string, unknown>> {
  const reply = result(await client.request("subscribe", { channel }));
  return snapshotState(reply.snapshot, channel);
}
export async function ownedObservationScenario(
  mode: JobMode,
  options: OwnedObservationOptions = {},
): Promise<void> {
  assert.ok(
    !options.hostBundle || options.ownedBundle,
    "Artifact acceptance requires the bundled owned fixture; source fallback is not artifact evidence",
  );
  const identity = await syntheticHostCredential();
  const material = hostTlsMaterial();
  const accepted: PeerConnection[] = [];
  const peer = await independentPeer(material, identity.certificatePem, proxySecret, (connection) =>
    accepted.push(connection),
  );
  const kit = hostKit(identity, peer.port, material.ca);
  const clients: ObservationClient[] = [];
  const failures: unknown[] = [];
  const startedAt = performance.now();
  let phase = "launch";
  let evidenceOwner: { messages: unknown[] } | undefined;
  try {
    const measured = mode === "capacity";
    const owner = kit.launch(
      "owned",
      options.ownedBundle,
      {},
      [kit.stateDir, mode],
      measured ? [queueMeasurementPreload] : [],
    );
    const checkpoint = measured ? queueCheckpoint(owner, "host") : undefined;
    evidenceOwner = owner;
    const connectionAt = async (index: number): Promise<PeerConnection> => {
      await until(
        () => {
          assert.equal(
            owner.child.exitCode,
            null,
            "Owned fixture must stay alive: production lifecycle must supply observation",
          );
          return accepted.length > index;
        },
        "authenticated Host connection",
        20000,
      );
      const connection = accepted[index];
      assert.ok(connection);
      return connection;
    };
    phase = "cold subscriptions";
    const first = await connectionAt(0);
    let client = observationClient(first);
    clients.push(client);
    const clientId = "independent-owned-observer";
    let retainedClientId = clientId;
    await initialize(client, clientId);
    await ready(owner);
    const firstJob = job(owner);
    const catalogue = result(
      await client.request("listSessions", { channel: rootURI, limit: 100 }),
    );
    assert.ok(Array.isArray(catalogue.items));
    assert.equal(catalogue.items.length, mode === "capacity" ? 63 : mode === "large" ? 64 : 1);
    const summary: unknown = catalogue.items[0];
    assert.ok(record(summary));
    assert.equal(summary.status, 1, "Idle session summary must not hide non-default work");
    assert.equal(summary.defaultChat, chatURI(0, "idle"));
    if (mode === "missing") assert.equal(summary.chats, undefined);
    if (mode === "unknown") {
      assert.ok(Array.isArray(summary.chats));
      assert.ok(summary.chats.every((chat: unknown) => record(chat) && chat.status === undefined));
    }
    const subscriptions = [rootURI];
    const count = mode === "capacity" || mode === "large" ? 63 : 1;
    for (let index = 0; index < count; index++) {
      assertPending(await subscribe(client, sessionURI(index)), index);
      subscriptions.push(sessionURI(index));
      if (index % 8 === 0) await client.heartbeat();
    }
    let partial = "";
    for (let index = 0; index < count; index++) {
      const state = await subscribe(client, chatURI(index));
      const text = assertPartial(state);
      if (index === 0) partial = text;
      subscriptions.push(chatURI(index));
    }
    if (count === 63) {
      const extraChannel = chatURI(0, mode === "capacity" ? "extra" : "idle");
      const extra = await subscribe(client, extraChannel);
      if (mode === "capacity") assertPartial(extra);
      else assert.equal(extra.activeTurn, undefined);
      subscriptions.push(extraChannel);
      assert.equal(subscriptions.length, 128, "Root counts toward the total subscription ceiling");
      const overflow = await client.request("subscribe", {
        channel: mode === "capacity" ? chatURI(0, "idle") : sessionURI(63),
      });
      assert.ok(
        record(overflow) && record(overflow.error),
        "129th subscription rejected without losing the connection",
      );
      assert.equal(overflow.error.code, -32603, "Valid resource exceeds subscription capacity");
    }
    await client.heartbeat();
    await progresses(owner, "cold subscription boundary");
    await checkpoint?.("cold");
    phase = "initial recovery";
    peer.disconnect();
    await progresses(owner, "independent disconnected owner");
    const second = await connectionAt(1);
    client = observationClient(second);
    clients.push(client);
    const recovered = await client.request("reconnect", {
      channel: rootURI,
      clientId,
      lastSeenServerSeq: 0,
      subscriptions,
    });
    if (mode === "large") {
      assert.ok(
        record(recovered) && record(recovered.error),
        "Oversized aggregate recovery is bounded",
      );
      peer.disconnect();
      client = observationClient(await connectionAt(2));
      clients.push(client);
      retainedClientId = "fresh-after-aggregate-limit";
      await initialize(client, retainedClientId);
      for (const channel of subscriptions.slice(1)) await subscribe(client, channel);
    } else {
      const recoveredSnapshots = snapshots(recovered);
      assert.equal(recoveredSnapshots.length, subscriptions.length);
      assert.equal(result(recovered).type, "snapshot");
      const recoveredSession = recoveredSnapshots.find((value) => value.resource === sessionURI(0));
      assertPending(snapshotState(recoveredSession, sessionURI(0)));
      const recoveredChat = recoveredSnapshots.find((value) => value.resource === chatURI(0));
      const text = assertPartial(snapshotState(recoveredChat, chatURI(0)));
      assert.ok(text.startsWith(partial), "Partial text survives source-preserving recovery");
    }
    await client.heartbeat();
    assert.equal(job(owner).jobId, firstJob.jobId);
    assert.equal(job(owner).starts, 1);
    await checkpoint?.("recovery");
    // Detach all 127 resources, chat before parent, while the independent job advances.
    // Interleave heartbeat replies with cleanup while actions remain independently paced.
    const detach = subscriptions
      .slice(1)
      .sort((a, b) => Number(a.startsWith("ahp-session:")) - Number(b.startsWith("ahp-session:")));
    const tail = [chatURI(0), sessionURI(0)];
    detach.splice(
      0,
      detach.length,
      ...detach.filter((channel) => !tail.includes(channel)),
      ...tail,
    );
    phase = "detach";
    const beforeDetach = job(owner).progress;
    for (let index = 0; index < detach.length; index++) {
      await client.notify("unsubscribe", { channel: detach[index] });
      if (index % 16 === 0) await client.heartbeat();
    }
    await client.heartbeat();
    assert.ok(job(owner).progress > beforeDetach, "Cleanup cannot control local progress");
    await checkpoint?.("detach");
    phase = "live pending checkpoint";
    // Start the outage with 150 autonomous ticks remaining until resolution, rather
    // than racing the last ten. Nominally 12 seconds remain in large mode,
    // within the existing 15-second completion wait.
    await until(() => job(owner).progress >= 300, "pending job before offline transitions", 15000);
    assertPending(await subscribe(client, sessionURI(0)));
    await subscribe(client, chatURI(0));
    const beforeOffline = pendingObservation(owner.messages.at(-1));
    assert.ok(beforeOffline.progress <= 375, "At least 75 ticks of pending-phase margin");
    assertOfflinePending(beforeOffline, 0n);
    for (const connection of accepted) assertNoEarlyRemoval(connection.replies);
    const recoveryIndex = accepted.length;
    phase = "disconnect pending source";
    await peer.stop();
    await until(
      () => accepted.every((connection) => connection.closed !== undefined),
      "peer sockets closed",
    );
    const disconnectedAt = process.hrtime.bigint();
    for (const connection of accepted) assertNoEarlyRemoval(connection.replies);
    phase = "independent offline pending observation";
    // Buffered IPC must not be mistaken for work performed after socket closure.
    // Search generation times so delayed batches cannot hide the first qualifying tick.
    let offlinePending: ReturnType<typeof pendingObservation> | undefined;
    await until(
      () => {
        offlinePending = owner.messages
          .map(pendingObservation)
          .find((observation) => BigInt(observation.observedAt) > disconnectedAt);
        return offlinePending !== undefined;
      },
      "owner observation generated after disconnect",
      1500,
    );
    assert.ok(offlinePending);
    assertOfflinePending(offlinePending, disconnectedAt);
    assert.ok(offlinePending.progress > beforeOffline.progress, "Later autonomous owner tick");
    await progresses(owner, "pending resolution and completion occur without a peer");
    phase = "offline completion";
    await until(() => job(owner).completions === 1, "one finite offline completion", 15000);
    const completedOffline = pendingObservation(owner.messages.at(-1));
    assert.equal(completedOffline.pending, 0, "Actual owner source resolved input while down");
    assert.equal(completedOffline.progress, 600);
    assert.equal(completedOffline.completions, 1);
    assert.equal(accepted.length, recoveryIndex, "No new connection before offline completion");
    for (const connection of accepted) assertNoEarlyRemoval(connection.replies);
    console.info(
      JSON.stringify({
        mode,
        phase,
        beforeTick: beforeOffline.progress,
        offlinePendingTick: offlinePending.progress,
        resolutionTick: 450,
        completionTick: completedOffline.progress,
        connections: accepted.length,
      }),
    );
    phase = "terminal recovery";
    await peer.start();
    client = observationClient(await connectionAt(recoveryIndex));
    clients.push(client);
    const terminalRecovery = snapshots(
      await client.request("reconnect", {
        channel: rootURI,
        clientId: retainedClientId,
        lastSeenServerSeq: 0,
        subscriptions: [rootURI, sessionURI(0), chatURI(0)],
      }),
    );
    const recoveredTerminal = snapshotState(
      terminalRecovery.find((value) => value.resource === chatURI(0)),
      chatURI(0),
    );
    assert.equal(
      recoveredTerminal.activeTurn,
      undefined,
      "Offline completion replaces active state",
    );
    const recoveredPending = snapshotState(
      terminalRecovery.find((value) => value.resource === sessionURI(0)),
      sessionURI(0),
    );
    assert.deepEqual(
      recoveredPending.inputNeeded,
      [],
      "Offline resolution does not resurrect pending input",
    );
    await client.heartbeat();
    const terminal = await subscribe(client, chatURI(0));
    assert.equal(terminal.activeTurn, undefined);
    assert.ok(Array.isArray(terminal.turns));
    const turn: unknown = terminal.turns[0];
    assert.ok(record(turn) && turn.id === "owned-turn" && turn.state === "complete");
    assert.ok(Array.isArray(turn.responseParts));
    const output: unknown = turn.responseParts[0];
    assert.ok(record(output));
    assert.equal(
      output.content,
      (mode === "large" ? "x".repeat(18000) : "partial:") +
        Array.from({ length: 119 }, (_, index) => `${(index + 1) * 5},`).join(""),
      "No lost or reordered deterministic output",
    );
    const settled = await subscribe(client, sessionURI(0));
    assert.deepEqual(settled.inputNeeded, []);
    assert.equal(job(owner).progress, 600);
    assert.equal(job(owner).starts, 1);
    assert.equal(job(owner).completions, 1);
    for (const [index, connection] of accepted.entries()) {
      const heartbeatIds = new Set(
        clients[index]?.sent
          .filter((entry) => entry.message.method === "ping")
          .map((entry) => entry.message.id),
      );
      assertPacing(connection.received, "Host receive", heartbeatIds);
      assertOrderedDeltas(connection.replies);
      const actions = connection.replies
        .filter((value) => value.method === "action")
        .map((value) => value.params);
      let previous = -1;
      for (const action of actions) {
        assert.ok(record(action) && typeof action.serverSeq === "number");
        assert.ok(action.serverSeq > previous, "Ordered native actions");
        previous = action.serverSeq;
      }
      assert.ok(
        connection.closed === undefined || connection.closed === 1006,
        "No overload/protocol close",
      );
    }
    for (const observed of clients) assertPacing(observed.sent, "client send");
    assert.ok(!owner.output().includes("paused"), "No overload pause");
    assert.deepEqual(peer.errors, []);
    await owner.stop();
    assert.equal(job(owner).closes, 1);
  } catch (error) {
    const last = evidenceOwner?.messages.at(-1);
    const lastConnection = accepted.at(-1);
    const lastClient = clients.at(-1);
    const lastReply = lastClient?.sent
      .filter(
        (entry) =>
          entry.message.id !== undefined &&
          lastConnection?.replies.some((reply) => reply.id === entry.message.id),
      )
      .at(-1);
    failures.push(
      new Error(
        JSON.stringify({
          mode,
          phase,
          elapsedMs: Math.round(performance.now() - startedAt),
          lastOwnerTick: record(last) ? last.progress : undefined,
          lastCorrelatedMethod: lastReply?.message.method,
          connections: accepted.length,
        }),
        { cause: error },
      ),
    );
    failures.push(error);
  } finally {
    await settleHostFixtures(failures, [() => kit.close(), () => peer.close()]);
  }
}
export function registerHostObservationAcceptance(options: OwnedObservationOptions = {}): void {
  test("actual CLI exposes an empty catalogue through the production signed connection", async () => {
    const identity = await syntheticHostCredential();
    const material = hostTlsMaterial();
    const peer = await independentPeer(material, identity.certificatePem, proxySecret);
    const kit = hostKit(identity, peer.port, material.ca);
    const failures: unknown[] = [];
    try {
      const host = kit.launch("cli", options.hostBundle);
      const connection = await peer.initialized(0);
      await ready(host);
      const client = observationClient(connection);
      const catalogue = await client.request("listSessions", { channel: rootURI, limit: 100 });
      assert.ok(record(catalogue));
      assert.equal(
        catalogue.error,
        undefined,
        "Production Host listSessions must support empty discovery",
      );
      assert.deepEqual(
        result(catalogue).items,
        [],
        "Empty production source is discoverable without a runtime",
      );
      await client.heartbeat();
      assert.equal(host.messages.length, 0);
      assert.deepEqual(peer.errors, []);
    } catch (error) {
      failures.push(error);
    } finally {
      await settleHostFixtures(failures, [() => kit.close(), () => peer.close()]);
    }
  }, 10000);
  for (const mode of ["compact", "unknown", "missing", "capacity", "large"] as const)
    test(
      `production Host ${mode} source: cold/recovery/detach, independent progress, ordered completion`,
      () => ownedObservationScenario(mode, options),
      45000,
    );
  test("Host process loss rejects old resume and fresh CLI does not restart local work", async () => {
    assert.ok(
      !options.hostBundle || options.ownedBundle,
      "Artifact acceptance requires the bundled owned fixture",
    );
    const identity = await syntheticHostCredential();
    const material = hostTlsMaterial();
    const connections: PeerConnection[] = [];
    const peer = await independentPeer(
      material,
      identity.certificatePem,
      proxySecret,
      (connection) => connections.push(connection),
    );
    const kit = hostKit(identity, peer.port, material.ca);
    const failures: unknown[] = [];
    try {
      const owner = kit.launch("owned", options.ownedBundle);
      await until(() => {
        assert.equal(owner.child.exitCode, null, "Lifecycle must supply observation source");
        return connections.length === 1;
      }, "first process");
      const first = connections[0];
      assert.ok(first);
      await initialize(observationClient(first), "lost-owner");
      await ready(owner);
      await progresses(owner, "before process loss");
      await kit.lose(owner);
      assert.equal(job(owner).completions, 0, "Killed work did not complete");
      const fresh = kit.launch("cli", options.hostBundle);
      await until(() => connections.length === 2, "explicit new process");
      const second = connections[1];
      assert.ok(second);
      const client = observationClient(second);
      const old = await client.request("reconnect", {
        channel: rootURI,
        clientId: "lost-owner",
        lastSeenServerSeq: 0,
        subscriptions: [rootURI, sessionURI(0), chatURI(0)],
      });
      assert.ok(record(old) && record(old.error), "Lost source cannot recover old runtime");
      const init = snapshots(
        await client.request("initialize", {
          channel: rootURI,
          clientId: "new-process",
          protocolVersions: ["0.3.0"],
          initialSubscriptions: [rootURI],
        }),
      );
      assert.deepEqual(snapshotState(init[0], rootURI), { agents: [] });
      assert.deepEqual(
        result(await client.request("listSessions", { channel: rootURI })).items,
        [],
      );
      await ready(fresh);
      await client.heartbeat();
      assert.equal(fresh.messages.length, 0, "CLI has no execution owner");
      assert.deepEqual(peer.errors, []);
    } catch (error) {
      failures.push(error);
    } finally {
      await settleHostFixtures(failures, [() => kit.close(), () => peer.close()]);
    }
  }, 20000);
}
