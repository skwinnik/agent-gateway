import assert from "node:assert/strict";
import { test, vi } from "vite-plus/test";
import { withNativeControl, initializeRequest } from "./fixtures/native-observation-control.ts";
import { NativeObservationScript, assertWirePacing } from "./fixtures/native-observation-script.ts";
import { object, rootResult, until } from "./fixtures/tunnel-native-peer.ts";
import {
  root,
  session,
  activeChat,
  pendingKinds,
  pendingInput,
  delta,
} from "./fixtures/native-observation-state.ts";

const rpc = (id: string, method: string, params: unknown) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});

test("native fixture explicitly serves empty baseline, discovery and root snapshot reconnect", async () => {
  await withNativeControl({}, async ({ send, reply }) => {
    send(initializeRequest("random-initialize"));
    assert.deepEqual(await reply("random-initialize"), {
      jsonrpc: "2.0",
      id: "random-initialize",
      result: rootResult(),
    });
    send(rpc("list-not-fixed-id", "listSessions", { channel: root, limit: 100 }));
    assert.deepEqual(object((await reply("list-not-fixed-id")).result), { items: [] });
    send(
      rpc("resume", "reconnect", {
        channel: root,
        clientId: "independent-control",
        subscriptions: [root],
        lastSeenServerSeq: 0,
      }),
    );
    assert.deepEqual(object((await reply("resume")).result), {
      type: "snapshot",
      snapshots: rootResult().snapshots,
    });
    send(rpc("heartbeat", "ping", { channel: root }));
    assert.equal((await reply("heartbeat")).result, null);
  });
});

test("native fence shares one deadline across causal rounds", async () => {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  const script = new NativeObservationScript();
  const send = vi.spyOn(script, "send").mockImplementation((message) => {
    script.sent.push({ at: performance.now(), bytes: 1, message });
    setTimeout(() => {
      script.received.push({
        at: performance.now(),
        bytes: 1,
        message: { id: "native-barrier", error: { code: -32601 } },
      });
      // A reply sent after this marker requires another round, not a fresh deadline.
      script.sent.push({ at: performance.now(), bytes: 1, message: { id: "causal-reply" } });
    }, 3000);
  });
  try {
    const rejected = assert.rejects(script.fence(), /Ordered wire processing fence/);
    await vi.advanceTimersByTimeAsync(5000);
    await rejected;
    assert.equal(send.mock.calls.length, 2);
    assert.equal(performance.now(), 5000);
  } finally {
    script.stop();
    send.mockRestore();
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});

test("native fence rejects an acknowledgement observed after its deadline", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const script = new NativeObservationScript();
  const send = vi.spyOn(script, "send").mockImplementation((message) => {
    script.sent.push({ at: performance.now(), bytes: 1, message });
    setTimeout(() => {
      // Simulate a delayed event-loop turn: the acknowledgement is visible
      // before the next poll, but the shared five-second deadline has passed.
      now = 5001;
      script.received.push({
        at: performance.now(),
        bytes: 1,
        message: { id: "native-barrier", error: { code: -32601 } },
      });
    }, 10);
  });
  try {
    const rejected = assert.rejects(script.fence(), /Ordered wire processing fence deadline/);
    void rejected.catch(() => {});
    await vi.advanceTimersByTimeAsync(10);
    await rejected;
    assert.equal(send.mock.calls.length, 1);
    assert.equal(script.received.length, 1);
    assert.equal(performance.now(), 5001);
  } finally {
    script.stop();
    send.mockRestore();
    clock.mockRestore();
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});

test("native scheduler still fails on a closing transport instead of dropping a reply", async () => {
  const script = new NativeObservationScript();
  try {
    await withNativeControl({ observation: script.receive }, async ({ send, reply, peer }) => {
      send(initializeRequest());
      await reply("initialize-control");
      const sent = script.sent.length;
      const state = vi.spyOn(peer.socket, "readyState", "get").mockReturnValue(2);
      try {
        script.reply(rpc("late", "ping", { channel: root }), null);
        await until(() => script.failure !== undefined, 1000, "Closing transport assertion");
        assert.throws(() => script.check(), /No delayed send after transport close/);
        assert.equal(script.sent.length, sent);
      } finally {
        state.mockRestore();
      }
    });
  } finally {
    script.stop();
  }
});

test("native scripted discovery and ordinary snapshots correlate arbitrary IDs and detach", async () => {
  const script = new NativeObservationScript();
  try {
    await withNativeControl({ observation: script.receive }, async ({ send, reply }) => {
      send(initializeRequest());
      await reply("initialize-control");
      send(rpc("list", "listSessions", { channel: root, limit: 100 }));
      assert.deepEqual(object((await reply("list")).result).items, script.catalogue);
      for (const channel of [session, activeChat]) {
        send(rpc(channel, "subscribe", { channel, view: { turns: 0 } }));
        assert.deepEqual(object((await reply(channel)).result).snapshot, script.snapshot(channel));
      }
      send({ jsonrpc: "2.0", method: "unsubscribe", params: { channel: activeChat } });
      await script.waitFor("unsubscribe");
      assert.equal(script.subscribed.has(activeChat), false);
      send(rpc("ping-during-discovery", "ping", { channel: root }));
      assert.equal((await reply("ping-during-discovery")).result, null);
    });
  } finally {
    script.stop();
  }
});

for (const kind of pendingKinds)
  test(`native pending ${kind} wire preserves originating IDs without answering`, async () => {
    const script = new NativeObservationScript();
    const request = pendingInput(kind);
    const state = script.states.get(session);
    assert.ok(state);
    state.inputNeeded = [request];
    try {
      await withNativeControl({ observation: script.receive }, async ({ send, reply }) => {
        send(initializeRequest());
        await reply("initialize-control");
        send(rpc("pending", "subscribe", { channel: session, view: { turns: 0 } }));
        const snapshot = object(object((await reply("pending")).result).snapshot);
        assert.deepEqual(object(snapshot.state).inputNeeded, [request]);
        assert.equal(request.chat, activeChat);
        assert.equal(request.id, `session-request-${kind}`);
        if (kind === "question") assert.equal(request.turnId, undefined);
        else assert.equal(request.turnId, "turn-native");
        assert.ok(
          script.received.every((sample) =>
            ["initialize", "subscribe"].includes(String(sample.message.method)),
          ),
        );
      });
    } finally {
      script.stop();
    }
  });

test("native script snapshot and replay response unions have no invented fields", async () => {
  for (const replay of [false, true]) {
    const script = new NativeObservationScript();
    if (replay)
      script.reconnectResult = {
        type: "replay",
        actions: [delta(2), delta(5)],
        missing: [session],
      };
    try {
      await withNativeControl({ observation: script.receive }, async ({ send, reply }) => {
        send(
          rpc("resume", "reconnect", {
            channel: root,
            clientId: "retained",
            lastSeenServerSeq: 1,
            subscriptions: [root, session, activeChat],
          }),
        );
        const result = object((await reply("resume")).result);
        assert.deepEqual(
          Object.keys(result).sort(),
          replay ? ["actions", "missing", "type"] : ["snapshots", "type"],
        );
        assert.equal(result.type, replay ? "replay" : "snapshot");
      });
    } finally {
      script.stop();
    }
  }
});

test("native fixture paces 128 messages and retains action order with bounded queue", async () => {
  const script = new NativeObservationScript();
  try {
    await withNativeControl({ observation: script.receive }, async ({ send, reply, replies }) => {
      send(initializeRequest());
      await reply("initialize-control");
      for (let seq = 1; seq <= 128; seq++) script.emit(delta(seq));
      send(rpc("concurrent-heartbeat", "ping", { channel: root }));
      await reply("concurrent-heartbeat");
      await until(
        () => replies.filter((item) => item.method === "action").length === 128,
        4500,
        "All paced actions",
      );
      assert.deepEqual(
        replies
          .filter((item) => item.method === "action")
          .map((item) => object(item.params).serverSeq),
        Array.from({ length: 128 }, (_, i) => i + 1),
      );
      assertWirePacing(script.sent);
      assert.ok(script.maximumQueuedCount <= 254);
      assert.ok(script.maximumQueuedBytes <= 4190208);
      assert.equal(script.queue.length, 0);
      assert.equal(script.queuedBytes, 0);
    });
  } finally {
    script.stop();
  }
}, 10000);

for (const bytes of [65536, 65537, 1048576])
  test(`native fixture accepts exact ${bytes}-byte gateway text frame`, async () => {
    await withNativeControl({}, async ({ send, reply }) => {
      const request = initializeRequest();
      const empty = { ...request, _meta: { padding: "" } };
      const overhead = Buffer.byteLength(JSON.stringify(empty));
      const message = { ...request, _meta: { padding: "x".repeat(bytes - overhead) } };
      assert.equal(Buffer.byteLength(JSON.stringify(message)), bytes);
      send(message);
      await reply("initialize-control");
    });
  });

test("native fixture cancels queued traffic on teardown", async () => {
  const script = new NativeObservationScript();
  try {
    await withNativeControl({ observation: script.receive }, async ({ send, reply, peer }) => {
      send(initializeRequest());
      await reply("initialize-control");
      for (let seq = 1; seq <= 20; seq++) script.emit(delta(seq));
      const sent = script.sent.length;
      script.stop();
      await peer.dispose();
      assert.equal(script.sent.length, sent);
      assert.equal(script.queue.length, 0);
      assert.equal(script.queuedBytes, 0);
    });
  } finally {
    script.stop();
  }
});

test("native fixture rejects exactly 1 MiB plus one inbound byte", async () => {
  const { exactFrame } = await import("./fixtures/native-observation-state.ts");
  const { within } = await import("./fixtures/tunnel-native-peer.ts");
  await withNativeControl({}, async ({ send, peer }) => {
    const message = exactFrame(initializeRequest(), 1048577);
    assert.equal(Buffer.byteLength(JSON.stringify(message)), 1048577);
    send(message);
    await within(peer.closed, 2500, "Inbound exact overflow rejected");
    assert.equal(peer.messages.length, 0);
  });
});

test("native script rejects execution requests instead of silently ignoring them", async () => {
  const script = new NativeObservationScript();
  try {
    await assert.rejects(
      withNativeControl({ observation: script.receive }, async ({ send, peer }) => {
        send(
          rpc("forbidden", "dispatchAction", {
            channel: root,
            action: { type: "fixture/unsupported" },
          }),
        );
        await until(() => peer.failure !== undefined, 1000, "Execution negative control");
        peer.check();
      }),
      /Observation-only methods/,
    );
  } finally {
    script.stop();
  }
});

test("native fixture serves 128 subscriptions and snapshot reconnect then removes 127", async () => {
  const script = new NativeObservationScript({ empty: true });
  for (let index = 0; index < 127; index++)
    script.states.set(`ahp-session:/control-${index}`, {
      provider: "fixture",
      title: "Control",
      status: 1,
      lifecycle: "ready",
      activeClients: [],
      chats: [],
    });
  try {
    await withNativeControl({ observation: script.receive }, async ({ send, reply }) => {
      send(initializeRequest());
      await reply("initialize-control");
      for (let index = 0; index < 127; index++) {
        send(rpc(`sub-${index}`, "subscribe", { channel: `ahp-session:/control-${index}` }));
        await reply(`sub-${index}`);
      }
      assert.equal(script.subscribed.size, 128);
      send(
        rpc("resume-128", "reconnect", {
          channel: root,
          clientId: "independent-control",
          lastSeenServerSeq: 0,
          subscriptions: [...script.subscribed],
        }),
      );
      const snapshots = object((await reply("resume-128")).result).snapshots;
      assert.ok(Array.isArray(snapshots));
      assert.equal(snapshots.length, 128);
      for (let index = 0; index < 127; index++) {
        send({
          jsonrpc: "2.0",
          method: "unsubscribe",
          params: { channel: `ahp-session:/control-${index}` },
        });
        await script.waitFor("unsubscribe", index + 1);
      }
      assert.deepEqual([...script.subscribed], [root]);
      assertWirePacing(script.sent);
    });
  } finally {
    script.stop();
  }
}, 10000);

test("native fixture enforces unsent count and byte reserves before sending", async () => {
  const { exactFrame } = await import("./fixtures/native-observation-state.ts");
  for (const bound of ["count", "bytes"]) {
    const script = new NativeObservationScript();
    try {
      if (bound === "count") {
        for (let index = 0; index < 254; index++)
          script.send({ jsonrpc: "2.0", method: "optional-fixture" });
        assert.equal(script.maximumQueuedCount, 254);
        assert.throws(
          () => script.send({ jsonrpc: "2.0", method: "optional-fixture" }),
          /queue reserve/,
        );
      } else {
        const frame = exactFrame({ jsonrpc: "2.0", method: "optional-fixture" }, 1048576);
        for (let index = 0; index < 3; index++) script.send(frame);
        assert.equal(script.maximumQueuedBytes, 3 * 1048576);
        assert.throws(() => script.send(frame), /queue reserve/);
      }
    } finally {
      script.stop();
    }
    assert.equal(script.queue.length, 0);
    assert.equal(script.queuedBytes, 0);
  }
});

test("native script tracks only subscriptions actually resumed by either result union", async () => {
  for (const type of ["replay", "snapshot"]) {
    const script = new NativeObservationScript();
    script.reconnectResult =
      type === "replay"
        ? { type, actions: [], missing: [session, activeChat] }
        : { type, snapshots: [script.snapshot(root)] };
    try {
      await withNativeControl({ observation: script.receive }, async ({ send, reply }) => {
        send(
          rpc("resume-missing", "reconnect", {
            channel: root,
            clientId: "retained",
            lastSeenServerSeq: 0,
            subscriptions: [root, session, activeChat],
          }),
        );
        await reply("resume-missing");
        assert.deepEqual([...script.subscribed], [root]);
        send(rpc("rediscovered", "subscribe", { channel: session }));
        await reply("rediscovered");
        assert.ok(script.subscribed.has(session));
      });
    } finally {
      script.stop();
    }
  }
});

test("native delegated execution identifies the client that owns the running tool", () => {
  const request = pendingInput("delegation");
  assert.deepEqual(object(request.toolCall).contributor, {
    kind: "client",
    clientId: request.clientId,
  });
});

for (const timing of ["held", "sent"] as const)
  test(`native fence includes causal subscription replies ${timing} after its marker`, async () => {
    let held: ReturnType<typeof rpc> | undefined;
    const script = new NativeObservationScript({
      onRequest(message) {
        if (message.method !== "subscribe") return false;
        assert.equal(typeof message.id, "string");
        held = rpc(String(message.id), "subscribe", message.params);
        return true;
      },
    });
    try {
      await withNativeControl({ observation: script.receive }, async ({ send, reply, replies }) => {
        send(initializeRequest());
        await reply("initialize-control");
        let completed = false;
        const fenced = script.fence().then(() => {
          completed = true;
        });
        // Attach a rejection handler immediately, including when a test assertion fails.
        void fenced.catch(() => {});
        await reply("native-barrier");
        send(rpc("causal-subscription", "subscribe", { channel: activeChat }));
        await script.waitFor("subscribe");
        assert.ok(held);
        if (timing === "sent") {
          script.reply(held, { snapshot: script.snapshot(activeChat) });
          await reply("causal-subscription");
          await script.drained();
        }
        send({ jsonrpc: "2.0", id: "native-barrier", error: { code: -32601 } });
        await until(
          () => script.received.some((item) => item.message.id === "native-barrier"),
          1000,
          "First marker acknowledged",
        );
        // A subsequent event-loop turn lets the fence consume that acknowledgement.
        await new Promise<void>((done) => setTimeout(done, 20));
        assert.equal(completed, false, "Causal reply still needs its own processing fence");
        if (timing === "held") {
          script.reply(held, { snapshot: script.snapshot(activeChat) });
          await reply("causal-subscription");
        }
        await until(
          () => replies.filter((item) => item.id === "native-barrier").length === 2,
          1000,
          "Causal reply followed by a second marker",
        );
        send({ jsonrpc: "2.0", id: "native-barrier", error: { code: -32601 } });
        await fenced;
        assert.equal(completed, true);
        assert.equal(script.outstanding.size, 0);
        assert.equal(script.queue.length, 0);
        assert.equal(script.peer?.code, undefined);
        script.check();
      });
    } finally {
      script.stop();
    }
  });
