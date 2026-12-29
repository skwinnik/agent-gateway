import assert from "node:assert/strict";
import { test, beforeAll, afterAll } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { launchHostFixture } from "./host-tunnel-process.ts";
import { nativeObservationGateway } from "./native-observation-gateway.ts";
import type { NativeGateway, NativeGatewayOptions } from "./native-observation-gateway.ts";
import type { NativeIdentity } from "./native-observation-signing.ts";
import { NativeObservationScript, assertWirePacing } from "./native-observation-script.ts";
import { object, within, until } from "./tunnel-native-peer.ts";
import type { WireObject } from "./tunnel-native-peer.ts";
import {
  root,
  session,
  idleChat,
  activeChat,
  backend,
  summary,
  sessionState,
  chat,
  pendingKinds,
  pendingInput,
  action,
  delta,
  exactFrame,
} from "./native-observation-state.ts";

type Context = {
  gateway: NativeGateway;
  scripts: NativeObservationScript[];
  attach(identity: NativeIdentity, script: NativeObservationScript): Promise<void>;
};
async function reconnect(
  context: Context,
  identity: NativeIdentity,
  old: NativeObservationScript,
  next: NativeObservationScript,
): Promise<WireObject> {
  await old.fence();
  old.stop();
  assert.ok(old.peer);
  await old.peer.dispose();
  await context.attach(identity, next);
  const request = await next.waitFor("reconnect");
  assert.equal(object(request.params).clientId, old.clientId, "Resume retains original client ID");
  await next.waitFor("listSessions");
  return object(request.params);
}
function retained(params: WireObject, resources: string[]): void {
  assert.ok(Array.isArray(params.subscriptions));
  for (const uri of resources) assert.ok(params.subscriptions.includes(uri), `Retained ${uri}`);
}

// Register this exact matrix against source, an isolated copied bundle, or the
// actual packed entry. No imports from protocol implementations or reducers.
export function registerNativeObservationAcceptance(options: NativeGatewayOptions = {}): void {
  let resourcesFile = options.resourcesFile;
  let directory: string | undefined;
  beforeAll(async () => {
    if (!options.entry && !resourcesFile) {
      directory = mkdtempSync(join(tmpdir(), "native-observation-resources-"));
      resourcesFile = join(directory, "resources.json");
      const prepare = launchHostFixture(resolve("tests/fixtures/prepare-gateway-resources.ts"), [
        resourcesFile,
      ]);
      try {
        assert.deepEqual(await within(prepare.done, 30000, "Shared UI resource preparation"), {
          code: 0,
          signal: null,
        });
      } finally {
        await prepare.stop();
      }
    }
  }, 35000);
  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });
  const acceptance = (
    name: string,
    run: (context: Context) => Promise<void>,
    timeout = 25000,
    measureQueues = false,
  ): void => {
    test(
      `native observation: ${name}`,
      async () => {
        const gateway = await nativeObservationGateway({
          ...options,
          resourcesFile,
          measureQueues,
        });
        const scripts: NativeObservationScript[] = [];
        const context: Context = {
          gateway,
          scripts,
          async attach(identity, script) {
            scripts.push(script);
            const peer = gateway.dial(identity, { observation: script.receive });
            await peer.initialized();
          },
        };
        try {
          await run(context);
        } finally {
          for (const script of scripts) script.stop();
          await gateway.close();
          for (const script of scripts) script.check();
        }
      },
      timeout,
    );
  };

  acceptance(
    "signed empty baseline positive control and fresh proof replay denial",
    async ({ gateway }) => {
      const identity = await gateway.enroll();
      const { nativeObservationHeaders } = await import("./native-observation-signing.ts");
      const headers = nativeObservationHeaders(identity);
      const peer = gateway.dial(identity, { headers });
      const init = await peer.initialized();
      assert.equal(init.method, "initialize");
      const replay = gateway.dial(identity, { headers });
      assert.equal(await within(replay.opened, 5500, "Fresh nonce required"), 403);
      assert.equal(peer.code, undefined);
    },
  );

  acceptance("trusted TLS and hostname negative controls", async ({ gateway }) => {
    const identity = await gateway.enroll();
    for (const extra of [{ ca: undefined }, { servername: "wrong.example.test" }]) {
      const peer = gateway.dial(identity, extra);
      assert.equal(await within(peer.opened, 5500, "TLS rejection"), 0);
      assert.equal(peer.messages.length, 0);
    }
    await gateway.dial(identity).initialized();
  });

  acceptance(
    "scripted empty handshake and ordered wire fence positive control",
    async (context) => {
      const script = new NativeObservationScript({ empty: true });
      await context.attach(await context.gateway.enroll(), script);
      await script.fence();
      assert.equal(script.peer?.code, undefined);
      assert.equal(script.sent[0]?.message.id, script.received[0]?.message.id);
    },
  );

  acceptance("empty catalogue is discovered without fabricated resources", async (context) => {
    const script = new NativeObservationScript({ empty: true });
    await context.attach(await context.gateway.enroll(), script);
    await script.waitFor("listSessions");
    await script.fence();
    assert.deepEqual([...script.subscribed], [root]);
  });

  for (const compact of [true, false])
    acceptance(
      `idle default and active non-default discovery compact=${compact}`,
      async (context) => {
        const identity = await context.gateway.enroll();
        const first = new NativeObservationScript({ compact });
        await context.attach(identity, first);
        await first.waitFor("listSessions");
        await first.observed(activeChat);
        const next = new NativeObservationScript({ compact });
        const params = await reconnect(context, identity, first, next);
        retained(params, [root, session, activeChat]);
        await next.fence();
        assert.equal(next.peer?.code, undefined);
      },
    );

  for (const kind of pendingKinds)
    acceptance(`pending ${kind} retains originating chat and clears offline`, async (context) => {
      const identity = await context.gateway.enroll();
      const idleMembers = [idleChat, activeChat].map((resource) => ({
        resource,
        title: "Idle member",
        status: 1,
        modifiedAt: "2026-01-01T00:00:00Z",
      }));
      const cleared: WireObject = { ...sessionState(), chats: idleMembers };
      // Omission is authoritative too: do not merge the old inputNeeded field.
      delete cleared.inputNeeded;
      const first = new NativeObservationScript();
      first.states.set(session, { ...cleared, inputNeeded: [pendingInput(kind)] });
      first.states.set(activeChat, chat(activeChat, false));
      await context.attach(identity, first);
      await first.observed(activeChat);
      const next = new NativeObservationScript({
        onRequest(message, script) {
          if (message.method === "reconnect")
            script.emit(
              action(session, 4, { type: "session/inputNeededSet", request: pendingInput(kind) }),
            );
          return false;
        },
      });
      // Retain the session, while pending input is the chat's only demand.
      next.catalogue = [{ ...summary(), status: 8, chats: idleMembers }];
      next.states.set(session, cleared);
      next.states.set(activeChat, chat(activeChat, false));
      next.reconnectResult = {
        type: "snapshot",
        snapshots: [
          next.snapshot(root, 9),
          next.snapshot(session, 5),
          next.snapshot(activeChat, 7),
        ],
      };
      const params = await reconnect(context, identity, first, next);
      retained(params, [root, session, activeChat]);
      await next.waitFor("unsubscribe");
      assert.equal(
        next.subscribed.has(activeChat),
        false,
        "Offline omission and snapshot floor clear stale pending demand",
      );
      next.emit(
        action(session, 10, { type: "session/inputNeededSet", request: pendingInput(kind) }),
      );
      await next.observed(activeChat);
      await next.fence();
      assert.ok(
        next.subscribed.has(activeChat),
        "Live pending input retains its originating chat through snapshot processing",
      );
      next.emit(
        action(session, 11, { type: "session/inputNeededRemoved", id: `session-request-${kind}` }),
      );
      await next.waitFor("unsubscribe", 2);
      await next.fence();
      assert.equal(
        next.subscribed.has(activeChat),
        false,
        "Live pending removal releases the idle originating chat",
      );
      const third = new NativeObservationScript();
      const after = await reconnect(context, identity, next, third);
      assert.deepEqual(after.subscriptions, [root, session]);
      assert.equal(
        after.lastSeenServerSeq,
        9,
        "Root floor remains the safe minimum after session removal at 11",
      );
    });

  acceptance(
    "ordered replay, sequence gaps, duplicate echoes and live interleaving",
    async (context) => {
      const identity = await context.gateway.enroll();
      const first = new NativeObservationScript();
      await context.attach(identity, first);
      await first.observed(activeChat);
      first.emit(delta(2));
      await first.fence();
      const replay = new NativeObservationScript({
        onRequest(message, script) {
          if (message.method !== "reconnect") return false;
          const params = object(message.params);
          assert.equal(
            params.lastSeenServerSeq,
            0,
            "Unchanged root and session floors remain safe",
          );
          script.clientId = String(params.clientId);
          assert.ok(Array.isArray(params.subscriptions));
          for (const uri of params.subscriptions) {
            assert.equal(typeof uri, "string");
            script.subscribed.add(String(uri));
          }
          script.emit(delta(11, "live-after-replay"));
          script.reply(message, {
            type: "replay",
            actions: [
              delta(2),
              delta(5),
              delta(5),
              {
                ...delta(8),
                origin: { clientId: "local-owner", clientSeq: 1 },
                rejectionReason: "rejected echo",
              },
            ],
            missing: [],
          });
          return true;
        },
      });
      await reconnect(context, identity, first, replay);
      replay.emit(action(root, 12, { type: "root/agentsChanged", agents: [backend()] }));
      replay.emit(action(session, 13, { type: "session/titleChanged", title: "Replayed session" }));
      const third = new NativeObservationScript();
      const params = await reconnect(context, identity, replay, third);
      assert.equal(params.lastSeenServerSeq, 11, "Replay before buffered live action");
      retained(params, [session, activeChat]);
    },
  );

  for (const recovery of ["replay", "snapshot"])
    acceptance(
      `snapshot boundaries apply lower resource actions and omit removed resources: ${recovery}`,
      async (context) => {
        const identity = await context.gateway.enroll();
        const first = new NativeObservationScript();
        await context.attach(identity, first);
        await first.observed(activeChat);
        const second = new NativeObservationScript();
        second.reconnectResult = {
          type: "snapshot",
          snapshots: [
            second.snapshot(root, 20),
            second.snapshot(session, 5),
            second.snapshot(activeChat, 10),
          ],
        };
        await reconnect(context, identity, first, second);
        second.emit(
          action(session, 7, { type: "session/inputNeededSet", request: pendingInput("question") }),
        );
        second.emit(delta(12));
        await second.fence();
        const third = new NativeObservationScript({ empty: true });
        third.reconnectResult =
          recovery === "replay"
            ? { type: "replay", actions: [], missing: [session, activeChat] }
            : { type: "snapshot", snapshots: [third.snapshot(root, 20)] };
        const lower = await reconnect(context, identity, second, third);
        assert.equal(
          lower.lastSeenServerSeq,
          7,
          "Lower session action applies below the root snapshot floor",
        );
        const fourth = new NativeObservationScript({ empty: true });
        const params = await reconnect(context, identity, third, fourth);
        assert.deepEqual(params.subscriptions, [root], "Missing session cascades into its chats");
        assert.equal(params.lastSeenServerSeq, 20);
        assert.equal(
          third.received.some((item) => item.message.method === "subscribe"),
          false,
          "Stale pre-outage catalogue cannot re-subscribe missing resources",
        );
      },
    );

  acceptance(
    "capability defaults, overrides, backend removal and read-only state never execute",
    async (context) => {
      const identity = await context.gateway.enroll();
      const script = new NativeObservationScript();
      const state = sessionState();
      assert.ok(Array.isArray(state.chats));
      state.chats = state.chats.map((value) => {
        const member = object(value);
        return member.resource === activeChat ? { ...member, provider: "override" } : member;
      });
      script.states.set(session, state);
      script.states.set(activeChat, {
        ...chat(),
        provider: "override",
        interactivity: "read-only",
      });
      script.states.set(root, {
        agents: [backend(), { ...backend({ multipleChats: {} }), provider: "override" }],
      });
      await context.attach(identity, script);
      await script.observed(activeChat);
      script.emit(
        action(root, 1, {
          type: "root/agentsChanged",
          agents: [backend({ multipleWorkingDirectories: {} })],
        }),
      );
      script.emit(
        action(session, 2, {
          type: "session/chatUpdated",
          chat: activeChat,
          changes: {
            title: "Hidden worker",
            status: 8,
            modifiedAt: "2026-01-02T00:00:00Z",
            interactivity: "hidden",
          },
        }),
      );
      await script.fence();
      const next = new NativeObservationScript();
      const params = await reconnect(context, identity, script, next);
      retained(params, [activeChat]);
      assert.equal(
        params.lastSeenServerSeq,
        0,
        "Chat floor stays below root and session capability updates",
      );
      assert.equal(next.peer?.code, undefined);
    },
  );

  acceptance(
    "pagination patches precede pages; removed and re-added resources get fresh subscriptions",
    async (context) => {
      let page = 0;
      const script = new NativeObservationScript({
        onRequest(message, peer) {
          if (message.method !== "listSessions") return false;
          const params = object(message.params);
          assert.equal(params.limit, 100);
          if (page++ === 0) {
            assert.equal(params.cursor, undefined);
            peer.notify("root/sessionSummaryChanged", {
              channel: root,
              session,
              changes: {
                title: "Patched before page",
                provider: "ignored-identity",
                chats: [
                  { resource: idleChat, title: "Idle default", status: 1 },
                  { resource: activeChat, title: "Active overlay", status: 8 },
                ],
              },
            });
            peer.reply(message, { items: [], nextCursor: "opaque:page/two" });
          } else {
            assert.equal(params.cursor, "opaque:page/two");
            peer.reply(message, { items: peer.catalogue });
          }
          return true;
        },
      });
      script.catalogue = [
        {
          ...summary(),
          chats: [
            { resource: idleChat, title: "Idle default", status: 1 },
            { resource: activeChat, title: "Stale idle page", status: 1 },
          ],
        },
      ];
      await context.attach(await context.gateway.enroll(), script);
      await script.waitFor("listSessions", 2);
      await script.observed(activeChat);
      script.notify("root/sessionRemoved", { channel: root, session });
      await script.waitFor("unsubscribe");
      await until(
        () => !script.subscribed.has(session) && !script.subscribed.has(activeChat),
        5000,
        "Removal cascades",
      );
      const previous = script.received.filter((item) => item.message.method === "subscribe").length;
      script.notify("root/sessionAdded", { channel: root, summary: summary() });
      await script.waitFor("subscribe", previous + 2);
      await script.observed(activeChat);
    },
  );

  acceptance("recovery catalogue removal wins over a stale rediscovery page", async (context) => {
    const identity = await context.gateway.enroll();
    const first = new NativeObservationScript();
    await context.attach(identity, first);
    await first.observed(activeChat);
    const next = new NativeObservationScript({
      onRequest(message, script) {
        if (message.method === "reconnect")
          script.notify("root/sessionRemoved", { channel: root, session });
        return false;
      },
    });
    await reconnect(context, identity, first, next);
    await next.fence();
    assert.deepEqual([...next.subscribed], [root]);
    assert.equal(
      next.received.some((item) => item.message.method === "subscribe"),
      false,
    );
    const final = new NativeObservationScript({ empty: true });
    const params = await reconnect(context, identity, next, final);
    assert.deepEqual(params.subscriptions, [root]);
  });

  acceptance("late subscribe reply after removal cannot survive recovery", async (context) => {
    let held: WireObject | undefined;
    const first = new NativeObservationScript({
      onRequest(message) {
        if (message.method === "subscribe" && object(message.params).channel === activeChat) {
          held = message;
          return true;
        }
        return false;
      },
    });
    const identity = await context.gateway.enroll();
    await context.attach(identity, first);
    await until(() => held !== undefined, 6000, "Held chat subscribe");
    assert.ok(held);
    first.notify("root/sessionRemoved", { channel: root, session });
    first.reply(held, { snapshot: first.snapshot(activeChat) });
    await first.fence();
    const next = new NativeObservationScript({ empty: true });
    const params = await reconnect(context, identity, first, next);
    assert.deepEqual(params.subscriptions, [root]);
  });

  acceptance("identical URIs stay registration-scoped through revocation", async (context) => {
    const leftIdentity = await context.gateway.enroll();
    const rightIdentity = await context.gateway.enroll();
    const left = new NativeObservationScript();
    const right = new NativeObservationScript();
    await context.attach(leftIdentity, left);
    await context.attach(rightIdentity, right);
    await Promise.all([left.observed(activeChat), right.observed(activeChat)]);
    await Promise.all([left.fence(), right.fence()]);
    await context.gateway.disable(leftIdentity);
    assert.ok(left.peer);
    assert.equal(await within(left.peer.closed, 2500, "Revoked native peer"), 4003);
    left.stop();
    right.emit(delta(3));
    await right.fence();
    const rightNext = new NativeObservationScript();
    const rightParams = await reconnect(context, rightIdentity, right, rightNext);
    retained(rightParams, [root, session, activeChat]);
    assert.equal(
      rightParams.lastSeenServerSeq,
      0,
      "Other registration retains its minimum root/session floor",
    );
    assert.equal(rightNext.peer?.code, undefined);
    await context.gateway.disable(leftIdentity, false);
    const leftNext = new NativeObservationScript();
    await context.attach(leftIdentity, leftNext);
    assert.equal(
      leftNext.received[0]?.message.method,
      "initialize",
      "Revocation discarded resume authority",
    );
  });

  for (const failure of ["required-state", "repeated-cursor", "oversized-frame"])
    acceptance(`bounded failure: ${failure}`, async (context) => {
      const script = new NativeObservationScript({
        onRequest(message, peer) {
          if (failure === "repeated-cursor" && message.method === "listSessions") {
            peer.reply(message, { items: [], nextCursor: "repeat" });
            return true;
          }
          if (failure === "required-state" && message.method === "subscribe") {
            peer.reply(message, {
              snapshot: {
                resource: object(message.params).channel,
                fromSeq: 0,
                state: { lifecycle: "ready" },
              },
            });
            return true;
          }
          return false;
        },
      });
      const identity = await context.gateway.enroll();
      await context.attach(identity, script);
      await script.waitFor("listSessions");
      if (failure === "oversized-frame") {
        assert.ok(script.peer);
        await script.fence();
        script.peer.socket.send("x".repeat(1048577));
        await within(script.peer.closed, 2500, "Over 1 MiB closes");
        return;
      }
      if (failure === "repeated-cursor") {
        await script.waitFor("listSessions", 2);
        await script.fence();
        assert.equal(
          script.received.filter((item) => item.message.method === "listSessions").length,
          2,
          "Repeated cursor cannot loop",
        );
      } else {
        await script.waitFor("subscribe");
        try {
          await script.fence();
        } catch (error) {
          if (script.peer?.code === undefined) throw error;
        }
        assert.ok(
          script.received.filter((item) => item.message.method === "subscribe").length <= 3,
          "Malformed state has bounded resynchronization",
        );
        if (script.peer?.code === undefined) {
          script.stop();
          assert.ok(script.peer);
          await script.peer.dispose();
          const next = new NativeObservationScript({ empty: true });
          await context.attach(identity, next);
          const handshake = next.received[0]?.message;
          assert.ok(handshake);
          if (handshake.method === "reconnect") {
            assert.deepEqual(
              object(handshake.params).subscriptions,
              [root],
              "Malformed state never becomes resumable",
            );
          } else {
            assert.equal(handshake.method, "initialize");
            assert.notEqual(object(handshake.params).clientId, script.clientId);
          }
        }
      }
    });

  for (const bytes of [65536, 65537, 1048576, 1048577])
    acceptance(`exact native frame boundary ${bytes}`, async (context) => {
      const script = new NativeObservationScript({
        onRequest(message, peer) {
          if (message.method !== "initialize") return false;
          peer.clientId = String(object(message.params).clientId);
          peer.subscribed.add(root);
          const response = exactFrame(
            {
              jsonrpc: "2.0",
              id: message.id,
              result: { protocolVersion: "0.3.0", serverSeq: 0, snapshots: [peer.snapshot(root)] },
            },
            bytes,
          );
          assert.equal(Buffer.byteLength(JSON.stringify(response)), bytes);
          if (bytes > 1048576) peer.peer?.send(response);
          else peer.send(response);
          return true;
        },
      });
      await context.attach(await context.gateway.enroll(), script);
      if (bytes > 1048576) {
        assert.ok(script.peer);
        await within(script.peer.closed, 2500, "Exact 1 MiB plus one rejects");
      } else {
        await script.waitFor("listSessions");
        await script.observed(activeChat);
        await script.fence();
        assert.equal(script.peer?.code, undefined);
      }
    });

  acceptance("valid active response snapshot above old 64 KiB limit", async (context) => {
    const script = new NativeObservationScript();
    const value = chat();
    value.activeTurn = {
      ...object(value.activeTurn),
      responseParts: [{ kind: "markdown", id: "part-native", content: "x".repeat(70000) }],
    };
    script.states.set(activeChat, value);
    await context.attach(await context.gateway.enroll(), script);
    await script.observed(activeChat);
    await script.fence();
    assert.ok(script.sent.some((item) => item.bytes > 65536));
    assert.equal(script.peer?.code, undefined);
  });

  acceptance(
    "128 subscriptions cold, oversized recovery fallback, detach with ordered actions and heartbeat",
    async (context) => {
      assert.ok(context.gateway.queueCheckpoint, "Production gateway measurement enabled");
      const checkpoint = context.gateway.queueCheckpoint;
      const identity = await context.gateway.enroll();
      const make = (): NativeObservationScript => {
        const script = new NativeObservationScript();
        script.catalogue = [];
        script.states.clear();
        script.states.set(root, { agents: [backend()] });
        // 1 root + 2 sessions + 125 active chats = exactly 128.
        for (let group = 0; group < 2; group++) {
          const uri = `ahp-session:/capacity-${group}`;
          const chats = Array.from(
            { length: group === 0 ? 63 : 62 },
            (_, index) => `ahp-chat:/capacity-${group}-${index}`,
          );
          script.catalogue.push({
            ...summary(uri, true, chats),
            status: 8,
            chats: chats.map((resource) => ({ resource, title: "Active", status: 8 })),
          });
          script.states.set(uri, {
            ...sessionState(chats),
            status: 8,
            chats: chats.map((resource) => ({
              resource,
              title: "Active",
              status: 8,
              modifiedAt: "2026-01-01T00:00:00Z",
            })),
          });
          for (const resource of chats)
            script.states.set(resource, {
              ...chat(resource),
              _meta: { padding: "x".repeat(9000) },
            });
        }
        return script;
      };
      const first = make();
      await context.attach(identity, first);
      await until(() => first.subscribed.size === 128, 12000, "128 cold subscriptions");
      await first.fence();
      assertWirePacing(first.received);
      assertWirePacing(first.sent);
      const rejected = make();
      rejected.options.onRequest = (message, script) => {
        if (message.method !== "reconnect") return false;
        assert.equal(object(message.params).clientId, first.clientId);
        const resources = object(message.params).subscriptions;
        assert.ok(Array.isArray(resources) && resources.length === 128);
        const combined = {
          type: "snapshot",
          snapshots: [...script.states.keys()].map((uri) => script.snapshot(uri)),
        };
        assert.ok(
          Buffer.byteLength(JSON.stringify(combined)) > 1048576,
          "Combined recovery really exceeds wire bound",
        );
        script.send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32603, message: "Snapshot exceeds connection limit" },
        });
        return true;
      };
      await checkpoint("cold");
      first.stop();
      assert.ok(first.peer);
      await first.peer.dispose();
      await context.attach(identity, rejected);
      await rejected.waitFor("reconnect");
      assert.ok(rejected.peer);
      await within(rejected.peer.closed, 7500, "Rejected resume closes for one fresh fallback");
      rejected.stop();
      const fresh = make();
      await context.attach(identity, fresh);
      assert.equal(fresh.received[0]?.message.method, "initialize");
      assert.notEqual(fresh.clientId, first.clientId);
      await until(() => fresh.subscribed.size === 128, 12000, "128 fresh fallback subscriptions");
      await checkpoint("recovery");
      assert.ok(fresh.peer);
      const freshPeer = fresh.peer;
      // Begin the burst just before the standard first 20-second heartbeat.
      // This is a timed stimulus, not a retry or a production clock override.
      await new Promise<void>((done) =>
        setTimeout(done, Math.max(0, freshPeer.initializedAt + 19500 - performance.now())),
      );
      for (let seq = 1; seq <= 90; seq++) {
        if (seq === 31)
          fresh.notify("root/sessionRemoved", {
            channel: root,
            session: "ahp-session:/capacity-1",
          });
        fresh.emit(
          action("ahp-chat:/capacity-0-0", seq, {
            type: "chat/delta",
            turnId: "turn-native",
            partId: "part-native",
            content: String(seq),
          }),
        );
      }
      fresh.notify("root/sessionRemoved", { channel: root, session: "ahp-session:/capacity-0" });
      await fresh.waitFor("ping", 1, 5000);
      await until(() => fresh.subscribed.size === 1, 10000, "127 paced detach notifications");
      await fresh.fence();
      assert.equal(fresh.peer?.code, undefined, "No overload disconnect");
      const ping = fresh.received.find((item) => item.message.method === "ping");
      const firstAction = fresh.sent.find((item) => item.message.method === "action");
      const lastDetach = fresh.received
        .filter((item) => item.message.method === "unsubscribe")
        .at(-1);
      assert.ok(
        ping && firstAction && lastDetach && ping.at >= firstAction.at && ping.at <= lastDetach.at,
        "Heartbeat overlaps ordered actions and mass detach",
      );
      assert.ok(fresh.maximumOutstanding <= 4);
      assertWirePacing(fresh.received);
      assertWirePacing(fresh.sent);
      assert.deepEqual(
        fresh.sent
          .filter((item) => item.message.method === "action")
          .map((item) => object(item.message.params).serverSeq),
        Array.from({ length: 90 }, (_, i) => i + 1),
        "No lost or reordered actions",
      );
      assert.ok(fresh.maximumQueuedCount <= 254 && fresh.maximumQueuedBytes <= 4190208);
      await checkpoint("detach");
    },
    50000,
    true,
  );
}
