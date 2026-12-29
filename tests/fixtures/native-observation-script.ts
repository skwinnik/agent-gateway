import assert from "node:assert/strict";
import { NativePeer, object, until } from "./tunnel-native-peer.ts";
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
} from "./native-observation-state.ts";

export type WireSample = { at: number; bytes: number; message: WireObject };
export type ScriptOptions = {
  compact?: boolean;
  empty?: boolean;
  onRequest?: (message: WireObject, script: NativeObservationScript) => boolean;
};
type Queued = { text: string; message: WireObject; deadline: number };
export class NativeObservationScript {
  readonly states = new Map<string, WireObject>();
  catalogue: WireObject[];
  readonly received: WireSample[] = [];
  readonly sent: WireSample[] = [];
  readonly subscribed = new Set<string>();
  readonly ids = new Set<string | number>();
  readonly outstanding = new Map<string | number, { method: string; at: number }>();
  maximumOutstanding = 0;
  readonly queue: Queued[] = [];
  queuedBytes = 0;
  maximumQueuedBytes = 0;
  maximumQueuedCount = 0;
  sequence = 0;
  clientId: string | undefined;
  reconnectResult: WireObject | undefined;
  peer: NativePeer | undefined;
  failure: Error | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  lastSend = -Infinity;
  options: ScriptOptions;
  constructor(options: ScriptOptions = {}) {
    this.options = options;
    this.catalogue = options.empty ? [] : [summary(session, options.compact ?? true)];
    this.states.set(root, {
      agents: options.empty ? [] : [backend()],
      _meta: { version: "not-a-capability" },
    });
    if (!options.empty) {
      this.states.set(session, sessionState());
      this.states.set(idleChat, chat(idleChat, false));
      this.states.set(activeChat, chat());
    }
  }
  readonly receive = (message: WireObject, peer: NativePeer): void => {
    if (!this.peer) peer.socket.once("close", () => this.stop());
    this.peer = peer;
    this.received.push({
      at: performance.now(),
      bytes: Buffer.byteLength(JSON.stringify(message)),
      message,
    });
    assert.ok(this.received.length <= 8192, "Bounded script observations");
    if (message.id === "native-barrier") {
      assert.equal(object(message.error).code, -32601);
      return;
    }
    const method = message.method;
    assert.ok(
      ["initialize", "reconnect", "listSessions", "subscribe", "unsubscribe", "ping"].includes(
        String(method),
      ),
      "Observation-only methods; no execution",
    );
    const params = object(message.params);
    if (method === "unsubscribe") {
      assert.equal(message.id, undefined, "Unsubscribe is a notification");
      assert.equal(typeof params.channel, "string");
      this.subscribed.delete(String(params.channel));
      return;
    }
    assert.ok(
      typeof message.id === "number" || typeof message.id === "string",
      "Correlated RPC ID",
    );
    assert.ok(!this.ids.has(message.id), "No reused RPC IDs on a connection");
    this.ids.add(message.id);
    assert.equal(peer.socket.extensions, "", "No compression");
    this.outstanding.set(message.id, { method: String(method), at: performance.now() });
    this.maximumOutstanding = Math.max(this.maximumOutstanding, this.outstanding.size);
    assert.ok(this.outstanding.size <= 4, "Four outstanding RPCs");
    assert.ok(
      [...this.outstanding.values()].filter((item) => item.method !== "ping").length <= 3,
      "Reserved heartbeat RPC slot",
    );
    if (this.options.onRequest?.(message, this)) return;
    if (method === "initialize") {
      assert.equal(params.channel, root);
      assert.deepEqual(params.protocolVersions, ["0.3.0"]);
      assert.deepEqual(params.initialSubscriptions, [root]);
      assert.ok(typeof params.clientId === "string" && params.clientId.length > 0);
      this.clientId = params.clientId;
      this.subscribed.add(root);
      this.reply(message, {
        protocolVersion: "0.3.0",
        serverSeq: this.sequence,
        snapshots: [this.snapshot(root)],
      });
    } else if (method === "reconnect") {
      assert.deepEqual(Object.keys(params).sort(), [
        "channel",
        "clientId",
        "lastSeenServerSeq",
        "subscriptions",
      ]);
      assert.equal(params.channel, root);
      assert.ok(typeof params.clientId === "string" && params.clientId.length > 0);
      assert.ok(
        Number.isSafeInteger(params.lastSeenServerSeq) && Number(params.lastSeenServerSeq) >= 0,
      );
      assert.ok(
        Array.isArray(params.subscriptions) &&
          params.subscriptions.every((uri) => typeof uri === "string"),
      );
      assert.ok(params.subscriptions.includes(root));
      assert.ok(params.subscriptions.length <= 128);
      for (const resource of params.subscriptions) this.subscribed.add(resource);
      this.clientId = params.clientId;
      const result = this.reconnectResult ?? {
        type: "snapshot",
        snapshots: params.subscriptions
          .filter((uri) => this.states.has(uri))
          .map((uri) => this.snapshot(uri)),
      };
      if (result.type === "snapshot") {
        assert.ok(Array.isArray(result.snapshots));
        const resumed = new Set(result.snapshots.map((value) => object(value).resource));
        for (const resource of this.subscribed)
          if (!resumed.has(resource)) this.subscribed.delete(resource);
      } else {
        assert.equal(result.type, "replay");
        assert.ok(Array.isArray(result.missing));
        for (const resource of result.missing) {
          assert.equal(typeof resource, "string");
          this.subscribed.delete(String(resource));
        }
      }
      this.reply(message, result);
    } else if (method === "listSessions") {
      assert.equal(params.channel, root);
      assert.equal(params.limit, 100);
      assert.equal(params.cursor, undefined, "Default script is non-paginating");
      this.reply(message, { items: this.catalogue });
    } else if (method === "subscribe") {
      assert.ok(typeof params.channel === "string");
      if (params.channel.startsWith("ahp-chat:")) assert.deepEqual(params.view, { turns: 0 });
      else if (params.view !== undefined) assert.deepEqual(params.view, { turns: 0 });
      assert.equal(params.delivery, undefined);
      assert.equal(params.flowControl, undefined);
      assert.ok(this.states.has(params.channel), "Only existing resources may be subscribed");
      assert.ok(!this.subscribed.has(params.channel), "Deduplicated ordinary subscription");
      this.subscribed.add(params.channel);
      assert.ok(this.subscribed.size <= 128, "128 subscriptions including root");
      this.reply(message, { snapshot: this.snapshot(params.channel) });
    } else if (method === "ping") {
      assert.deepEqual(params, { channel: root });
      this.reply(message, null);
    }
  };
  snapshot(resource: string, fromSeq = this.sequence): WireObject {
    const state = this.states.get(resource);
    assert.ok(state, "Script snapshot exists");
    return { resource, state, fromSeq };
  }
  reply(request: WireObject, result: unknown): void {
    this.send({ jsonrpc: "2.0", id: request.id, result });
  }
  notify(method: string, params: WireObject): void {
    this.send({ jsonrpc: "2.0", method, params });
  }
  emit(envelope: WireObject): void {
    assert.ok(typeof envelope.serverSeq === "number");
    this.sequence = Math.max(this.sequence, envelope.serverSeq);
    this.notify("action", envelope);
  }
  send(message: WireObject): void {
    const text = JSON.stringify(message);
    const bytes = Buffer.byteLength(text);
    assert.ok(bytes <= 1048576, "Native fixture frame bound");
    assert.ok(
      this.queue.length < 254 && this.queuedBytes + bytes <= 4190208,
      "Native fixture queue reserve",
    );
    this.queue.push({ text, message, deadline: performance.now() + 4500 });
    this.queuedBytes += bytes;
    this.maximumQueuedBytes = Math.max(this.maximumQueuedBytes, this.queuedBytes);
    this.maximumQueuedCount = Math.max(this.maximumQueuedCount, this.queue.length);
    this.schedule();
  }
  private schedule(): void {
    if (this.timer || !this.queue.length) return;
    // Deliberately conservative independent scheduler: <=72/s, >=14ms spacing.
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        try {
          const next = this.queue.shift();
          if (!next) return;
          this.queuedBytes -= Buffer.byteLength(next.text);
          assert.ok(this.peer?.socket.readyState === 1, "No delayed send after transport close");
          assert.ok(performance.now() <= next.deadline, "Queue-inclusive fixture deadline");
          if (typeof next.message.id === "string" || typeof next.message.id === "number") {
            const pending = this.outstanding.get(next.message.id);
            if (pending) {
              assert.ok(
                performance.now() - pending.at <
                  (pending.method === "initialize" || pending.method === "reconnect"
                    ? 5000
                    : 10000),
                "Queue-inclusive request deadline",
              );
              this.outstanding.delete(next.message.id);
            }
          }
          assert.ok(performance.now() - this.lastSend >= 10, "At least 10ms between native sends");
          this.peer.socket.send(next.text);
          this.lastSend = performance.now();
          this.sent.push({
            at: this.lastSend,
            bytes: Buffer.byteLength(next.text),
            message: next.message,
          });
          this.schedule();
        } catch (error) {
          this.failure = error instanceof Error ? error : new Error("Native scheduler failure");
        }
      },
      Math.max(0, 14 - (performance.now() - this.lastSend)),
    );
  }
  async waitFor(method: string, count = 1, ms = 6000): Promise<WireObject> {
    await until(
      () => {
        this.check();
        return this.received.filter((item) => item.message.method === method).length >= count;
      },
      ms,
      `Native wire ${method} #${count} deadline`,
    );
    const found = this.received.filter((item) => item.message.method === method)[count - 1];
    assert.ok(found);
    return found.message;
  }
  async observed(resource: string, ms = 6000): Promise<void> {
    await until(
      () => {
        this.check();
        return this.subscribed.has(resource);
      },
      ms,
      `Native subscription deadline: ${resource}`,
    );
  }
  async fence(): Promise<void> {
    const deadline = performance.now() + 5000;
    for (;;) {
      this.check();
      assert.equal(this.peer?.code, undefined, "Peer stays connected through ordered wire fence");
      assert.ok(performance.now() < deadline, "Ordered wire processing fence deadline");
      const before = this.received.filter((item) => item.message.id === "native-barrier").length;
      const marker = {
        jsonrpc: "2.0",
        id: "native-barrier",
        method: "native/barrier",
        params: { channel: root },
      };
      this.send(marker);
      await until(
        () => {
          this.check();
          return (
            this.peer?.code !== undefined ||
            this.received.filter((item) => item.message.id === "native-barrier").length > before
          );
        },
        Math.max(0, deadline - performance.now()),
        "Ordered wire processing fence",
      );
      assert.equal(this.peer?.code, undefined, "Peer stays connected through ordered wire fence");
      // Processing a catalogue or snapshot can cause another request before the
      // marker acknowledgement. Its reply must also precede an acknowledged
      // marker, even if the local queue has already drained in the meantime.
      if (
        this.sent.at(-1)?.message === marker &&
        this.queue.length === 0 &&
        this.outstanding.size === 0
      ) {
        assert.ok(performance.now() < deadline, "Ordered wire processing fence deadline");
        return;
      }
      await until(
        () => {
          this.check();
          return (
            this.peer?.code !== undefined ||
            (this.queue.length === 0 && this.outstanding.size === 0)
          );
        },
        Math.max(0, deadline - performance.now()),
        "Causal fixture replies before wire fence deadline",
      );
    }
  }
  async drained(): Promise<void> {
    await until(
      () => {
        this.check();
        return this.queue.length === 0;
      },
      5000,
      "Native queue drain",
    );
  }
  check(): void {
    this.peer?.check();
    if (this.failure) throw this.failure;
  }
  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.queue.length = 0;
    this.queuedBytes = 0;
    this.outstanding.clear();
  }
}
export function assertWirePacing(samples: WireSample[]): void {
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index];
    assert.ok(sample);
    const window = samples.slice(0, index + 1).filter((item) => sample.at - item.at < 1000);
    assert.ok(window.length <= 90, "At most 90 messages per sliding second");
    assert.ok(
      window.filter((item) => item.message.method !== "ping" && item.message.result !== null)
        .length <= 80,
      "At most 80 ordinary messages per sliding second",
    );
    // Receive timestamps can bunch in an OS read; exact spacing belongs to sender tests.
    assert.ok(sample.bytes <= 1048576, "Exact 1 MiB wire boundary");
  }
}
