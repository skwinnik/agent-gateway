import { expect, test } from "vite-plus/test";
import { setTimeout as delay } from "node:timers/promises";
import { createHostObservation } from "./host-observation.ts";
import { runTunnelConnection } from "./tunnel-connection.ts";
import { loopback, savedTunnelIdentity, tunnelPeer } from "./tunnel.test-helper.ts";
import { record } from "./observation-types.ts";
import { summary, session, chat } from "./observation.test-helper.ts";

test("real local WSS carries 128 subscriptions, ordered live actions, detach and snapshot recovery", async () => {
  const source = createHostObservation();
  const channels = ["ahp-root://"];
  for (let group = 0; group < 2; group++) {
    const chats = Array.from({ length: group === 0 ? 64 : 61 }, (_, i) => ({
      ...chat,
      resource: `ahp-chat:/${group}-${i}`,
    }));
    const resource = `ahp-session:/${group}`;
    source.addSession({ ...summary, resource }, { ...session, chats }, chats);
    channels.push(resource, ...chats.map((c) => c.resource));
  }
  source.dispatch("ahp-chat:/0-0", {
    type: "chat/turnStarted",
    turnId: "job",
    startedAt: summary.createdAt,
    message: { text: "synthetic", origin: { kind: "user" } },
  });
  source.dispatch("ahp-chat:/0-0", {
    type: "chat/responsePart",
    turnId: "job",
    part: { kind: "markdown", id: "text", content: "x".repeat(70_000) },
  });
  const saved = await savedTunnelIdentity();
  const received: { method: unknown; at: number; value: Record<string, unknown> }[] = [];
  const pending = new Map<
    string,
    {
      resolve(value: Record<string, unknown>): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  let connection = 0;
  let resolvePeer: ((ws: import("ws").default) => void) | undefined;
  let peerReady = new Promise<import("ws").default>((resolve) => {
    resolvePeer = resolve;
  });
  const peer = await tunnelPeer((ws) => {
    connection++;
    ws.on("message", (data) => {
      const value: unknown = JSON.parse(Buffer.isBuffer(data) ? data.toString("utf8") : "null");
      if (!record(value)) return;
      received.push({ method: value.method, at: performance.now(), value });
      if (typeof value.id === "string") {
        const waiter = pending.get(value.id);
        if (waiter) {
          pending.delete(value.id);
          clearTimeout(waiter.timer);
          waiter.resolve(value);
        }
      }
    });
    resolvePeer?.(ws);
  });
  let serial = 0;
  let lastSend = -Infinity;
  const request = async (
    ws: import("ws").default,
    method: string,
    params: unknown,
  ): Promise<Record<string, unknown>> => {
    const wait = lastSend + 14 - performance.now();
    if (wait > 0) await delay(wait);
    const id = String(++serial);
    lastSend = performance.now();
    const result = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Local RPC deadline"));
      }, 5000);
      pending.set(id, { resolve, reject, timer });
    });
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    return result;
  };
  const abort = new AbortController();
  const hardDeadline = setTimeout(() => abort.abort(), 20_000);
  let running: Promise<unknown> | undefined;
  const run = (): Promise<unknown> =>
    runTunnelConnection(
      { stateDir: saved.stateDir, origin: "https://enroll.example", observation: source },
      abort.signal,
      { phase() {}, failed() {} },
      { tcpPort: peer.port, ca: peer.ca, lookup: loopback },
    );
  try {
    running = run();
    let ws = await peerReady;
    expect(await request(ws, "ping", { channel: "ahp-root://" })).toMatchObject({ result: null });
    expect(
      await request(ws, "initialize", {
        channel: "ahp-root://",
        clientId: "wire",
        protocolVersions: ["0.3.0"],
        initialSubscriptions: ["ahp-root://"],
      }),
    ).toHaveProperty("result");
    for (const channel of channels.slice(1))
      expect(await request(ws, "subscribe", { channel, view: { turns: 0 } })).toMatchObject({
        result: { snapshot: { resource: channel } },
      });
    for (let i = 0; i < 80; i++) {
      source.dispatch("ahp-session:/0", { type: "session/titleChanged", title: String(i) });
      // Both endpoints share this test process: yield so receiver timestamps
      // measure delivery rather than a batch held behind synchronous job work.
      await delay(1);
    }
    expect(await request(ws, "ping", { channel: "ahp-root://" })).toMatchObject({ result: null });
    await delay(2500);
    const actions = received.filter((r) => r.method === "action").map((r) => r.value.params);
    expect(actions).toHaveLength(80);
    expect(
      actions.map((a) => (record(a) && record(a.action) ? a.action.title : undefined)),
    ).toEqual(Array.from({ length: 80 }, (_, i) => String(i)));
    for (const start of received)
      expect(
        received.filter((r) => r.at >= start.at && r.at < start.at + 990).length,
      ).toBeLessThanOrEqual(90);
    ws.close(1011);
    expect(await running).toEqual({ retry: true, reason: "network" });
    source.dispatch("ahp-chat:/0-0", {
      type: "chat/delta",
      turnId: "job",
      partId: "text",
      content: " offline",
    });
    peerReady = new Promise((resolve) => {
      resolvePeer = resolve;
    });
    running = run();
    ws = await peerReady;
    const recovery = await request(ws, "reconnect", {
      channel: "ahp-root://",
      clientId: "wire",
      lastSeenServerSeq: 0,
      subscriptions: channels,
    });
    if (!record(recovery.result) || !Array.isArray(recovery.result.snapshots))
      throw new Error("Missing recovery snapshots");
    expect(recovery.result.snapshots).toHaveLength(128);
    expect(
      recovery.result.snapshots.find((s: unknown) => record(s) && s.resource === "ahp-chat:/0-0"),
    ).toMatchObject({
      state: { activeTurn: { responseParts: [{ content: `${"x".repeat(70_000)} offline` }] } },
    });
    expect(await request(ws, "ping", { channel: "ahp-root://" })).toMatchObject({ result: null });
    for (const channel of channels.slice(1)) {
      await delay(14);
      ws.send(JSON.stringify({ jsonrpc: "2.0", method: "unsubscribe", params: { channel } }));
    }
    const count = received.filter((r) => r.method === "action").length;
    source.dispatch("ahp-session:/0", { type: "session/titleChanged", title: "detached" });
    await delay(30);
    expect(received.filter((r) => r.method === "action")).toHaveLength(count);
    ws.close(4001);
    expect(await running).toEqual({ retry: false, reason: "superseded" });
    expect(connection).toBe(2);
  } finally {
    clearTimeout(hardDeadline);
    abort.abort();
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Fixture cleanup"));
    }
    await peer.close();
    await running;
    source.close();
    saved.cleanup();
  }
}, 25_000);
