import { EventEmitter } from "node:events";
import { afterEach, expect, test, vi } from "vite-plus/test";
import * as ahp from "./agent-ahp.ts";
import type { AgentRpc, RpcResult } from "./agent-ahp.ts";
import { createObservationContext } from "./agent-observation.ts";
import { createAgentTunnels } from "./agent-tunnels.ts";

class Peer extends EventEmitter {
  bufferedAmount = 0;
  sent: { id?: number; method: string; params: Record<string, unknown> }[] = [];
  send(text: string, callback: (error?: Error) => void): void {
    const value: unknown = JSON.parse(text);
    if (
      !value ||
      typeof value !== "object" ||
      !("method" in value) ||
      typeof value.method !== "string" ||
      !("params" in value) ||
      !value.params ||
      typeof value.params !== "object" ||
      Array.isArray(value.params)
    )
      throw new Error("Invalid outbound fixture request");
    const params: Record<string, unknown> = { ...value.params };
    const id = "id" in value ? value.id : undefined;
    if (id !== undefined && typeof id !== "number") throw new Error("Invalid fixture ID");
    this.sent.push({ method: value.method, params, id });
    callback();
  }
  pong(_data: Uint8Array, _mask: boolean, callback: (error?: Error) => void): void {
    callback();
  }
  close(): void {}
  terminate(): void {
    this.emit("close");
  }
  reply(method: string, result: unknown): void {
    const request = [...this.sent].reverse().find((item) => item.method === method);
    expect(request).toBeDefined();
    this.emit(
      "message",
      Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: request?.id, result })),
      false,
    );
  }
  notify(method: string, params: unknown): void {
    this.emit("message", Buffer.from(JSON.stringify({ jsonrpc: "2.0", method, params })), false);
  }
}
const summary = {
  resource: "ahp-session:/s",
  provider: "p",
  title: "Session",
  status: 1,
  createdAt: "now",
  modifiedAt: "now",
  chats: [],
};
const root = {
  protocolVersion: "0.3.0",
  serverSeq: 0,
  snapshots: [{ resource: "ahp-root://", fromSeq: 0, state: { agents: [] } }],
};
afterEach(() => vi.useRealTimers());

type LimitRequest = { method: string; done: (result: RpcResult) => void };
type LimitRpc = {
  requests: LimitRequest[];
  input: Parameters<typeof ahp.startAgentAhp>[0];
  available: boolean;
  disposed: boolean;
};
type LimitConnection = {
  peer: LimitRpc;
  failures: string[];
  ready: ReturnType<typeof vi.fn>;
  dispose(): void;
};
type LimitHarness = {
  create(id: string): ReturnType<typeof createObservationContext>;
  connect(context: ReturnType<typeof createObservationContext>): LimitConnection;
  close(): void;
};
function limitHarness(): LimitHarness {
  vi.useFakeTimers();
  // Exercise coordinator budgets directly: the wire's 100/s receiver limit and
  // five-second handshake otherwise reject before 2048 recovery notifications.
  // The stub retains callbacks for stale-reply probes and honors RPC disposal.
  const peers: LimitRpc[] = [];
  const contexts: ReturnType<typeof createObservationContext>[] = [];
  const connections: { dispose(): void }[] = [];
  const spy = vi.spyOn(ahp, "startAgentAhp").mockImplementation((input): AgentRpc => {
    const peer: LimitRpc = { input, requests: [], available: true, disposed: false };
    peers.push(peer);
    return {
      request(method, _params, done) {
        peer.requests.push({
          method,
          done: (result) => {
            if (!peer.disposed && input.current()) done(result);
          },
        });
        return true;
      },
      notify(_method, _params, valid, sent) {
        if (!valid || valid()) sent?.();
      },
      available: () => peer.available,
      dispose: () => {
        peer.disposed = true;
      },
    };
  });
  const create = (id: string): ReturnType<typeof createObservationContext> => {
    const context = createObservationContext(id, () => true);
    contexts.push(context);
    return context;
  };
  const connect = (context: ReturnType<typeof createObservationContext>): LimitConnection => {
    let live = true;
    const failures: string[] = [];
    const ready = vi.fn();
    const connection = context.connect(
      new Peer(),
      () => live,
      ready,
      (reason) => {
        failures.push(reason);
        live = false;
        connection.dispose();
      },
    );
    const peer = peers.at(-1);
    if (!peer) throw new Error("Missing coordinator RPC fixture");
    const dispose = (): void => {
      live = false;
      connection.dispose();
    };
    connections.push({ dispose });
    return { peer, failures, ready, dispose };
  };
  return {
    create,
    connect,
    close(): void {
      for (const connection of connections) connection.dispose();
      for (const context of contexts) context.revoke();
      spy.mockRestore();
      expect(peers.every((peer) => peer.disposed)).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    },
  };
}
function limitRequest(peer: LimitRpc, method: string): LimitRequest {
  const request = [...peer.requests].reverse().find((request) => request.method === method);
  if (!request) throw new Error(`Missing ${method} coordinator request`);
  return request;
}
function limitReply(peer: LimitRpc, method: string, value: unknown): void {
  limitRequest(peer, method).done({ ok: true, value });
}

test.each([
  ["count", 0],
  ["count", 1],
  ["bytes", 0],
  ["bytes", 1],
] as const)(
  "recovery staging exact %s boundary plus %i",
  (kind, excess) => {
    const h = limitHarness();
    try {
      const c = h.create("affected");
      const other = h.create("unrelated");
      for (const context of [c, other]) {
        const initial = h.connect(context);
        limitReply(initial.peer, "initialize", root);
        limitReply(initial.peer, "listSessions", { items: [summary] });
        if (context === c) initial.dispose();
      }
      const unaffected = other.read();
      const unaffectedCounts = other.counts();
      // Disconnect only the affected registration, retaining its validated root.
      // Connecting again below exercises the actual reconnect branch.
      const baseline = c.counts();
      const recovery = h.connect(c);
      const reply = limitRequest(recovery.peer, "reconnect");
      const notifications = Array.from({ length: kind === "count" ? 2048 + excess : 3 }, () => ({
        method: "root/sessionSummaryChanged",
        params: { channel: "ahp-root://", session: summary.resource, changes: { title: "雪😀" } },
      }));
      if (kind === "bytes") {
        // Empty walk accounting (2) plus one root action array ([[]], 4).
        const target = 2097152 - 2 - 4 + excess;
        let padding = target - Buffer.byteLength(JSON.stringify(notifications));
        for (const n of notifications) {
          const size = Math.min(700000, padding);
          n.params.changes.title += "x".repeat(size);
          padding -= size;
        }
        expect(padding).toBe(0);
        expect(Buffer.byteLength(JSON.stringify(notifications)) + 6).toBe(2097152 + excess);
      }
      for (const n of notifications) recovery.peer.input.notification(n.method, n.params);
      expect(recovery.failures).toEqual(excess ? ["protocol"] : []);
      expect(recovery.ready).not.toHaveBeenCalled();
      expect(c.read().freshness).toBe(excess ? "stale" : "recovering");
      expect(c.read().catalogueComplete).toBe(false);
      expect(c.read().sessions[0]?.summary.title).toBe(summary.title);
      expect(c.resumable()).toBe(excess === 0);
      if (excess) {
        expect(c.read().reasons).toContain("capacity");
        expect(recovery.peer.disposed).toBe(true);
        expect(c.counts()).toEqual(baseline);
        const failed = c.read();
        reply.done({ ok: true, value: { type: "replay", missing: [], actions: [] } });
        expect(c.read()).toEqual(failed);
        const fresh = h.connect(c);
        expect(fresh.peer.requests[0]?.method).toBe("initialize");
        limitReply(fresh.peer, "initialize", root);
        limitReply(fresh.peer, "listSessions", { items: [summary] });
        reply.done({ ok: true, value: { type: "replay", missing: [], actions: [] } });
        expect(c.read().sessions[0]?.summary.title).toBe(summary.title);
        expect(recovery.ready).not.toHaveBeenCalled();
      } else {
        expect(c.counts().bytes).toBe(
          baseline.bytes + Buffer.byteLength(JSON.stringify(notifications)) - 2,
        );
        reply.done({ ok: true, value: { type: "replay", missing: [], actions: [] } });
        expect(recovery.ready).toHaveBeenCalledTimes(1);
        expect(c.read().freshness).toBe("current");
        expect(c.read().sessions[0]?.summary.title).toBe(
          notifications.at(-1)?.params.changes.title,
        );
        limitReply(recovery.peer, "listSessions", { items: [summary] });
        expect(c.read().catalogueComplete).toBe(true);
        recovery.dispose();
        const retained = c.counts();
        const next = h.connect(c);
        expect(next.peer.requests[0]?.method).toBe("reconnect");
        expect(c.counts()).toEqual(retained);
        limitReply(next.peer, "reconnect", { type: "replay", missing: [], actions: [] });
        limitReply(next.peer, "listSessions", { items: [summary] });
        expect(c.read().sessions[0]?.summary.title).toBe(summary.title);
      }
      expect(other.read()).toEqual(unaffected);
      expect(other.counts()).toEqual(unaffectedCounts);
    } finally {
      h.close();
    }
  },
  30000,
);

test.each([
  ["reply", 29999],
  ["reply", 30000],
  ["reply", 30001],
  ["dispatch", 29999],
  ["dispatch", 30000],
  ["dispatch", 30001],
] as const)("catalogue walk %s deadline at %i ms", (phase, elapsed) => {
  const h = limitHarness();
  try {
    const c = h.create("affected");
    const other = h.create("unrelated");
    const connection = h.connect(c);
    const isolated = h.connect(other);
    for (const peer of [connection.peer, isolated.peer]) {
      limitReply(peer, "initialize", root);
      limitReply(peer, "listSessions", { items: [summary] });
    }
    const unaffected = other.read();
    const unaffectedCounts = other.counts();
    const baseline = c.counts();
    vi.advanceTimersByTime(60000);
    limitReply(isolated.peer, "listSessions", { items: [summary] });
    const start = Date.now();
    const staged = { ...summary, resource: "ahp-session:/staged" };
    if (phase === "dispatch") connection.peer.available = false;
    limitReply(connection.peer, "listSessions", { items: [staged], nextCursor: "next" });
    const oldReply = limitRequest(connection.peer, "listSessions");
    expect(c.read().sessions.map((s) => s.summary.resource)).toEqual([summary.resource]);
    expect(c.counts().bytes).toBeGreaterThan(baseline.bytes);
    const requests = connection.peer.requests.length;
    // Move wall time without expiring an individual RPC: this isolates the walk
    // deadline from the independent ten-second request timeout.
    vi.setSystemTime(start + elapsed);
    connection.peer.available = true;
    if (phase === "dispatch") connection.peer.input.capacity();
    else oldReply.done({ ok: true, value: { items: [staged] } });
    const accepted = elapsed < 30000;
    if (phase === "dispatch") {
      expect(connection.peer.requests.length).toBe(requests + Number(accepted));
      if (accepted) limitReply(connection.peer, "listSessions", { items: [staged] });
    }
    expect(connection.failures).toEqual([]);
    expect(c.read().freshness).toBe("current");
    expect(c.read().catalogueComplete).toBe(accepted);
    if (!accepted) expect(c.read().observationComplete).toBe(false);
    expect(c.read().sessions.map((s) => s.summary.resource)).toEqual([
      accepted ? staged.resource : summary.resource,
    ]);
    if (!accepted) {
      expect(c.read().reasons).toContain("catalogue");
      expect(c.counts()).toEqual(baseline);
      const failed = c.read();
      oldReply.done({ ok: true, value: { items: [] } });
      expect(c.read()).toEqual(failed);
      const pages = (): LimitRequest[] =>
        connection.peer.requests.filter((r) => r.method === "listSessions");
      const count = pages().length;
      vi.advanceTimersByTime(29999);
      expect(pages()).toHaveLength(count);
      vi.advanceTimersByTime(1);
      expect(pages()).toHaveLength(count + 1);
      oldReply.done({ ok: true, value: { items: [] } });
      expect(c.read().catalogueComplete).toBe(false);
      limitReply(connection.peer, "listSessions", { items: [summary] });
      expect(c.read().catalogueComplete).toBe(true);
      expect(c.counts()).toEqual(baseline);
      oldReply.done({ ok: true, value: { items: [] } });
      expect(c.read().sessions.map((s) => s.summary.resource)).toEqual([summary.resource]);
      expect(c.counts()).toEqual(baseline);
    }
    expect(other.read()).toEqual(unaffected);
    expect(other.counts()).toEqual(unaffectedCounts);
  } finally {
    h.close();
  }
});

test("discovers all pages and overlays patches that precede their page", () => {
  vi.useFakeTimers();
  const t = createAgentTunnels();
  const p = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
  p.reply("initialize", root);
  vi.advanceTimersByTime(20);
  p.reply("listSessions", { items: [], nextCursor: "next" });
  p.notify("root/sessionSummaryChanged", {
    channel: "ahp-root://",
    session: summary.resource,
    changes: { title: "Patched", provider: "forged" },
  });
  vi.advanceTimersByTime(20);
  p.reply("listSessions", { items: [summary] });
  expect(t.read("a")?.sessions[0]?.summary).toMatchObject({ title: "Patched", provider: "p" });
  expect(t.read("a")?.catalogueComplete).toBe(true);
  t.shutdown();
});
test("disconnect makes observations stale and disable clears disconnected authority", () => {
  vi.useFakeTimers();
  const t = createAgentTunnels();
  const p = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
  p.reply("initialize", root);
  vi.advanceTimersByTime(20);
  p.reply("listSessions", { items: [summary] });
  p.emit("close");
  expect(t.read("a")?.freshness).toBe("stale");
  t.disable("a");
  expect(t.read("a")).toBeUndefined();
  t.shutdown();
});

const member = { resource: "ahp-chat:/c", title: "Chat", status: 1, modifiedAt: "now" };
const sessionState = {
  provider: "p",
  title: "Session",
  status: 1,
  lifecycle: "ready",
  activeClients: [],
  chats: [member],
};
const chatState = {
  ...member,
  turns: [],
  activeTurn: {
    id: "t",
    startedAt: "now",
    message: { text: "hello", origin: { kind: "user" } },
    responseParts: [{ kind: "markdown", id: "part", content: "a" }],
  },
};
function setup(items: unknown[] = [summary]) {
  vi.useFakeTimers();
  const t = createAgentTunnels();
  const p = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
  p.reply("initialize", root);
  vi.advanceTimersByTime(20);
  p.reply("listSessions", { items });
  return { t, p };
}
function snapshotReply(p: Peer, resource: string, state: unknown, fromSeq = 0): void {
  p.reply("subscribe", { snapshot: { resource, state, fromSeq } });
}
function action(p: Peer, channel: string, serverSeq: number, value: unknown): void {
  p.notify("action", { channel, serverSeq, action: value });
}
test("unknown compact activity probes idle sessions and retains an active non-default chat", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  expect(t.read("a")?.sessions[0]?.chats[0]?.state?.activeTurn?.id).toBe("t");
  action(p, member.resource, 4, { type: "chat/delta", turnId: "t", partId: "part", content: "b" });
  action(p, member.resource, 4, { type: "chat/delta", turnId: "t", partId: "part", content: "b" });
  expect(t.read("a")?.sessions[0]?.chats[0]?.state?.activeTurn?.responseParts[0]?.content).toBe(
    "ab",
  );
  action(p, member.resource, 7, { type: "chat/turnComplete", turnId: "other", duration: 2 });
  expect(t.read("a")?.sessions[0]?.chats[0]?.state?.activeTurn?.id).toBe("t");
  expect(
    p.sent.every((r) =>
      ["initialize", "listSessions", "subscribe", "unsubscribe"].includes(r.method),
    ),
  ).toBe(true);
  t.shutdown();
});
test("replay uses retained client identity, resource floors and buffers live traffic", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState, 2);
  p.emit("close");
  const next = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
  expect(next.sent[0]?.method).toBe("reconnect");
  expect(next.sent[0]?.params.clientId).toBe(p.sent[0]?.params.clientId);
  action(next, member.resource, 10, {
    type: "chat/delta",
    turnId: "t",
    partId: "part",
    content: "c",
  });
  next.reply("reconnect", {
    type: "replay",
    missing: [],
    actions: [
      {
        channel: member.resource,
        serverSeq: 5,
        action: { type: "chat/delta", turnId: "t", partId: "part", content: "b" },
      },
    ],
  });
  expect(t.read("a")?.sessions[0]?.chats[0]?.state?.activeTurn?.responseParts[0]?.content).toBe(
    "abc",
  );
  vi.advanceTimersByTime(20);
  expect(next.sent.some((r) => r.method === "listSessions")).toBe(true);
  t.shutdown();
});
test("snapshot recovery replaces pending state and honors different per-resource boundaries", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, {
    ...sessionState,
    inputNeeded: [
      { id: "q", kind: "chatInput", chat: member.resource, request: { id: "request" } },
    ],
  });
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  p.emit("close");
  const next = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
  next.reply("reconnect", {
    type: "snapshot",
    snapshots: [
      { resource: "ahp-root://", fromSeq: 50, state: { agents: [] } },
      { resource: summary.resource, fromSeq: 20, state: sessionState },
      { resource: member.resource, fromSeq: 5, state: chatState },
    ],
  });
  action(next, member.resource, 8, {
    type: "chat/delta",
    turnId: "t",
    partId: "part",
    content: "b",
  });
  expect(t.read("a")?.sessions[0]?.state?.inputNeeded).toBeUndefined();
  expect(t.read("a")?.sessions[0]?.chats[0]?.state?.activeTurn?.responseParts[0]?.content).toBe(
    "ab",
  );
  t.shutdown();
});
test("repeated cursors preserve old catalogue and cannot claim completeness", () => {
  const { t, p } = setup();
  // Move forward with heartbeats served so refresh can run.
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(20000);
    p.reply("ping", null);
  }
  vi.advanceTimersByTime(20);
  p.reply("listSessions", { items: [], nextCursor: "loop" });
  vi.advanceTimersByTime(20);
  p.reply("listSessions", { items: [], nextCursor: "loop" });
  expect(t.read("a")?.catalogueComplete).toBe(false);
  expect(t.read("a")?.sessions).toHaveLength(1);
  t.shutdown();
});
test("retained caches expire without live sockets and changed fingerprints initialize fresh", () => {
  const { t, p } = setup();
  p.emit("close");
  vi.advanceTimersByTime(300000);
  expect(t.read("a")).toBeUndefined();
  const next = new Peer();
  t.accept({ agentId: "a", fingerprint: "other", expiresAt: Date.now() + 600000 }, next);
  expect(next.sent[0]?.method).toBe("initialize");
  t.shutdown();
  expect(vi.getTimerCount()).toBe(0);
});
test("read snapshots are detached and immutable and registrations isolate identical resources", () => {
  const { t, p } = setup();
  const view = t.read("a");
  expect(Object.isFrozen(view?.sessions[0]?.summary)).toBe(true);
  const other = new Peer();
  t.accept({ agentId: "b", fingerprint: "f", expiresAt: Date.now() + 600000 }, other);
  other.reply("initialize", root);
  vi.advanceTimersByTime(20);
  other.reply("listSessions", { items: [{ ...summary, title: "Other" }] });
  p.notify("root/sessionRemoved", { channel: "ahp-root://", session: summary.resource });
  expect(t.read("a")?.sessions).toHaveLength(0);
  expect(t.read("b")?.sessions[0]?.summary.title).toBe("Other");
  t.shutdown();
});
test("explicit overlapping interest deduplicates and removal defeats late subscribe replies", () => {
  const { t, p } = setup();
  const one = t.interest("a", summary.resource);
  const two = t.interest("a", summary.resource);
  expect(one).toBeDefined();
  expect(two).toBeDefined();
  vi.advanceTimersByTime(20);
  expect(p.sent.filter((r) => r.method === "subscribe")).toHaveLength(1);
  one?.dispose();
  snapshotReply(p, summary.resource, { ...sessionState, chats: [] });
  expect(t.read("a")?.sessions[0]?.state).toBeDefined();
  two?.dispose();
  vi.advanceTimersByTime(20);
  expect(p.sent.some((r) => r.method === "unsubscribe")).toBe(true);
  const three = t.interest("a", summary.resource);
  vi.advanceTimersByTime(20);
  p.notify("root/sessionRemoved", { channel: "ahp-root://", session: summary.resource });
  p.notify("root/sessionAdded", { channel: "ahp-root://", summary });
  snapshotReply(p, summary.resource, sessionState);
  expect(t.read("a")?.sessions[0]?.state).toBeUndefined();
  three?.dispose();
  t.shutdown();
});
test("continuation is distinct from history, honors default full, and recomputes providers", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  action(p, "ahp-root://", 1, {
    type: "root/agentsChanged",
    agents: [{ provider: "p", displayName: "P", description: "", models: [] }],
  });
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  const initial = t.read("a")?.sessions[0]?.chats[0];
  expect(initial?.continuation.available).toBe(true);
  expect(initial?.capabilities.multipleChats).toBe(false);
  action(p, "ahp-root://", 10, { type: "root/agentsChanged", agents: [] });
  const next = t.read("a")?.sessions[0]?.chats[0];
  expect(next?.history.available).toBe(true);
  expect(next?.observation.available).toBe(true);
  expect(next?.continuation.reason).toBe("provider-unavailable");
  p.emit("close");
  expect(t.read("a")?.sessions[0]?.chats[0]?.continuation.reason).toBe("stale");
  t.shutdown();
});
test("rejected reconnect closes transiently and next authenticated socket initializes fresh", () => {
  const { t, p } = setup();
  p.emit("close");
  const next = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
  next.emit(
    "message",
    Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        id: next.sent[0]?.id,
        error: { code: -32601, message: "Unsupported" },
      }),
    ),
    false,
  );
  expect(t.phase("a")).toBeUndefined();
  const fresh = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, fresh);
  expect(fresh.sent[0]?.method).toBe("initialize");
  t.shutdown();
});
test("probe budget is finite and rotates across refreshes without immediate re-probes", () => {
  const { t, p } = setup(
    Array.from({ length: 20 }, (_, i) => ({
      ...summary,
      resource: `ahp-session:/${i}`,
      chats: undefined,
    })),
  );
  for (let i = 0; i < 16; i++) {
    vi.advanceTimersByTime(20);
    const request = p.sent.filter((r) => r.method === "subscribe")[i];
    expect(request).toBeDefined();
    p.emit(
      "message",
      Buffer.from(
        JSON.stringify({
          jsonrpc: "2.0",
          id: request?.id,
          result: {
            snapshot: {
              resource: request?.params.channel,
              fromSeq: 0,
              state: { ...sessionState, chats: [] },
            },
          },
        }),
      ),
      false,
    );
  }
  vi.advanceTimersByTime(100);
  expect(p.sent.filter((r) => r.method === "subscribe")).toHaveLength(16);
  expect(t.read("a")?.observationComplete).toBe(false);
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(20000);
    p.reply("ping", null);
  }
  p.reply("listSessions", {
    items: Array.from({ length: 20 }, (_, i) => ({
      ...summary,
      resource: `ahp-session:/${i}`,
      chats: undefined,
    })),
  });
  vi.advanceTimersByTime(50);
  expect(p.sent.filter((r) => r.method === "subscribe")[16]?.params.channel).toBe(
    "ahp-session:/16",
  );
  t.shutdown();
});

test("128 total subscriptions stay paced, retain active work and detach without stale cleanup", () => {
  const members = Array.from({ length: 64 }, (_, i) => ({
    ...member,
    resource: `ahp-chat:/${i}`,
    status: 8,
  }));
  const items = Array.from({ length: 63 }, (_, i) => ({
    ...summary,
    resource: `ahp-session:/${i}`,
    status: 8,
    chats: i === 0 ? members : [],
  }));
  const { t, p } = setup(items);
  let cursor = 0;
  for (let tick = 0; tick < 600; tick++) {
    vi.advanceTimersByTime(10);
    while (cursor < p.sent.length) {
      const r = p.sent[cursor++];
      if (!r || r.method !== "subscribe") continue;
      const channel = r.params.channel;
      if (typeof channel !== "string") throw new Error("Missing channel");
      const state = channel.startsWith("ahp-session:")
        ? { ...sessionState, status: 8, chats: channel === "ahp-session:/0" ? members : [] }
        : { ...chatState, resource: channel, status: 8 };
      p.emit(
        "message",
        Buffer.from(
          JSON.stringify({
            jsonrpc: "2.0",
            id: r.id,
            result: { snapshot: { resource: channel, fromSeq: 0, state } },
          }),
        ),
        false,
      );
    }
  }
  expect(t.stats().subscriptions).toBe(128);
  expect(t.phase("a")).toBe("ready");
  expect(p.sent.filter((r) => r.method === "subscribe")).toHaveLength(127);
  p.notify("root/sessionAdded", {
    channel: "ahp-root://",
    summary: { ...summary, resource: "ahp-session:/excess", status: 8 },
  });
  expect(t.stats().subscriptions).toBe(128);
  expect(t.read("a")?.reasons).toContain("capacity");
  p.notify("root/sessionRemoved", { channel: "ahp-root://", session: "ahp-session:/0" });
  vi.advanceTimersByTime(1500);
  expect(p.sent.filter((r) => r.method === "unsubscribe")).toHaveLength(65);
  expect(t.phase("a")).toBe("ready");
  t.shutdown();
});
test.each([1024, 1025])(
  "catalogue count boundary %i never deletes on an incomplete walk",
  (count) => {
    const { t, p } = setup();
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(20000);
      p.reply("ping", null);
    }
    vi.advanceTimersByTime(20);
    p.reply("listSessions", {
      items: Array.from({ length: count }, (_, i) => ({
        ...summary,
        resource: `ahp-session:/${i}`,
      })),
    });
    expect(t.read("a")?.catalogueComplete).toBe(count === 1024);
    expect(t.read("a")?.sessions.length).toBe(count === 1024 ? 1024 : 1);
    t.shutdown();
  },
);
test("unknown relevant actions get only two resynchronizations in one minute", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  for (let i = 0; i < 3; i++) {
    action(p, member.resource, i + 1, { type: "chat/futureMutation" });
    vi.advanceTimersByTime(20);
    if (i < 2) snapshotReply(p, member.resource, chatState, i + 1);
  }
  expect(
    p.sent.filter((r) => r.method === "subscribe" && r.params.channel === member.resource),
  ).toHaveLength(3);
  expect(t.read("a")?.sessions[0]?.chats[0]?.observation.available).toBe(false);
  t.shutdown();
});

test("recovery rejects conflicting duplicates and decreasing server order without publishing", () => {
  for (const actions of [
    [
      { channel: "ahp-root://", serverSeq: 5, action: { type: "root/agentsChanged", agents: [] } },
      {
        channel: "ahp-root://",
        serverSeq: 5,
        action: {
          type: "root/agentsChanged",
          agents: [{ provider: "other", displayName: "Other", description: "", models: [] }],
        },
      },
    ],
    [
      { channel: "ahp-root://", serverSeq: 5, action: { type: "root/agentsChanged", agents: [] } },
      { channel: "ahp-root://", serverSeq: 4, action: { type: "root/agentsChanged", agents: [] } },
    ],
  ]) {
    const { t, p } = setup();
    p.emit("close");
    const next = new Peer();
    t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
    next.reply("reconnect", { type: "replay", missing: [], actions });
    expect(t.phase("a")).toBeUndefined();
    expect(t.read("a")?.freshness).not.toBe("current");
    t.shutdown();
  }
});
test("queued subscription actions apply only beyond the returned snapshot floor", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  action(p, member.resource, 4, {
    type: "chat/delta",
    turnId: "t",
    partId: "part",
    content: "already-included",
  });
  action(p, member.resource, 8, { type: "chat/delta", turnId: "t", partId: "part", content: "b" });
  snapshotReply(p, member.resource, chatState, 5);
  expect(t.read("a")?.sessions[0]?.chats[0]?.state?.activeTurn?.responseParts[0]?.content).toBe(
    "ab",
  );
  t.shutdown();
});
test("pending snapshot sets and removals preserve exact request identities", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  const request = {
    id: "session-id",
    chat: member.resource,
    kind: "chatInput",
    request: { id: "question-id", questions: [{ id: "q", kind: "boolean", message: "Continue?" }] },
  };
  action(p, summary.resource, 2, { type: "session/inputNeededSet", request });
  expect(t.read("a")?.sessions[0]?.state?.inputNeeded).toEqual([request]);
  action(p, summary.resource, 3, { type: "session/inputNeededRemoved", id: "session-id" });
  expect(t.read("a")?.sessions[0]?.state?.inputNeeded).toEqual([]);
  t.shutdown();
});
test("default changes never retarget an existing internal handle", () => {
  const first = { ...member, status: 1 };
  const second = { ...member, resource: "ahp-chat:/second", status: 1 };
  const { t, p } = setup([{ ...summary, chats: [first, second] }]);
  const handle = t.interest("a", summary.resource);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, {
    ...sessionState,
    chats: [first, second],
    defaultChat: first.resource,
  });
  vi.advanceTimersByTime(20);
  snapshotReply(p, first.resource, { ...first, turns: [] });
  action(p, summary.resource, 1, {
    type: "session/defaultChatChanged",
    defaultChat: second.resource,
  });
  vi.advanceTimersByTime(50);
  expect(p.sent.filter((r) => r.method === "subscribe").map((r) => r.params.channel)).toEqual([
    summary.resource,
    first.resource,
  ]);
  handle?.dispose();
  t.shutdown();
});
test("staging byte overflow aborts a catalogue walk instead of deleting cached entries", () => {
  const { t, p } = setup();
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(20000);
    p.reply("ping", null);
  }
  vi.advanceTimersByTime(20);
  for (let i = 0; i < 3; i++)
    p.notify("root/sessionSummaryChanged", {
      channel: "ahp-root://",
      session: summary.resource,
      changes: { _meta: { opaque: "x".repeat(800000) } },
    });
  expect(t.phase("a")).toBe("ready");
  expect(t.read("a")?.catalogueComplete).toBe(false);
  expect(t.read("a")?.sessions).toHaveLength(1);
  t.shutdown();
});

test("active demand preempts idle interest at capacity without evicting active work for probes", async () => {
  const items = Array.from({ length: 128 }, (_, i) => ({
    ...summary,
    resource: `ahp-session:/${i}`,
  }));
  const { t, p } = setup(items);
  const handles = items.slice(0, 127).map((s) => t.interest("a", s.resource));
  expect(t.stats().subscriptions).toBe(128);
  p.notify("root/sessionSummaryChanged", {
    channel: "ahp-root://",
    session: "ahp-session:/127",
    changes: { status: 8 },
  });
  expect(t.stats().subscriptions).toBe(128);
  expect(t.read("a")?.reasons).toContain("capacity");
  for (const h of handles) h?.dispose();
  await vi.advanceTimersByTimeAsync(2000);
  expect(t.phase("a")).toBe("ready");
  expect(p.sent.filter((r) => r.method === "subscribe").map((r) => r.params.channel)).toContain(
    "ahp-session:/127",
  );
  t.shutdown();
});
test("chat moves revoke the old relationship and handle until a new parent is validated", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  const handle = t.interest("a", summary.resource, member.resource);
  expect(handle).toBeDefined();
  action(p, member.resource, 1, { type: "chat/moved", session: "ahp-session:/new", provider: "p" });
  expect(t.read("a")?.sessions[0]?.chats).not.toContainEqual(
    expect.objectContaining({ resource: member.resource, freshness: "current" }),
  );
  expect(t.interest("a", summary.resource, member.resource)).toBeUndefined();
  handle?.dispose();
  t.shutdown();
});
test("disconnected credential expiry clears state and handles synchronously on read", () => {
  const { t, p } = setup();
  p.emit("close");
  vi.setSystemTime(Date.now() + 600001);
  expect(t.read("a")).toBeUndefined();
  expect(t.stats().subscriptions).toBe(0);
  t.shutdown();
});

test("late subscribe after sent cleanup gets a compensating unsubscribe", () => {
  const { t, p } = setup();
  const handle = t.interest("a", summary.resource);
  vi.advanceTimersByTime(20);
  handle?.dispose();
  vi.advanceTimersByTime(20);
  expect(p.sent.filter((r) => r.method === "unsubscribe")).toHaveLength(1);
  snapshotReply(p, summary.resource, { ...sessionState, chats: [] });
  vi.advanceTimersByTime(20);
  expect(p.sent.filter((r) => r.method === "unsubscribe")).toHaveLength(2);
  expect(t.read("a")?.sessions[0]?.state).toBeUndefined();
  t.shutdown();
});
test("aggregate catalogue limits isolate agents and evict disconnected caches first", () => {
  vi.useFakeTimers();
  const t = createAgentTunnels();
  const peers: Peer[] = [];
  const items = Array.from({ length: 1024 }, (_, i) => ({
    ...summary,
    resource: `ahp-session:/${i}`,
  }));
  for (let i = 0; i < 17; i++) {
    const p = new Peer();
    peers.push(p);
    t.accept({ agentId: String(i), fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
    p.reply("initialize", root);
    vi.advanceTimersByTime(20);
    p.reply("listSessions", { items });
  }
  expect(t.stats().sessions).toBe(16384);
  expect(t.read("16")?.catalogueComplete).toBe(false);
  expect(t.read("0")?.sessions).toHaveLength(1024);
  peers[0]?.emit("close");
  const fresh = new Peer();
  t.accept({ agentId: "17", fingerprint: "f", expiresAt: Date.now() + 600000 }, fresh);
  fresh.reply("initialize", root);
  vi.advanceTimersByTime(20);
  fresh.reply("listSessions", { items });
  expect(t.read("0")).toBeUndefined();
  expect(t.read("17")?.catalogueComplete).toBe(true);
  expect(t.stats().sessions).toBe(16384);
  t.shutdown();
});

test("per-registration cached bytes refuse excess snapshots without truncating retained active state", () => {
  const items = Array.from({ length: 11 }, (_, i) => ({
    ...summary,
    resource: `ahp-session:/${i}`,
    status: 8,
  }));
  const { t, p } = setup(items);
  let cursor = 0;
  for (let tick = 0; tick < 80; tick++) {
    vi.advanceTimersByTime(10);
    while (cursor < p.sent.length) {
      const r = p.sent[cursor++];
      if (r?.method !== "subscribe") continue;
      p.emit(
        "message",
        Buffer.from(
          JSON.stringify({
            jsonrpc: "2.0",
            id: r.id,
            result: {
              snapshot: {
                resource: r.params.channel,
                fromSeq: 0,
                state: {
                  ...sessionState,
                  status: 8,
                  chats: [],
                  _meta: { opaque: "x".repeat(800000) },
                },
              },
            },
          }),
        ),
        false,
      );
    }
  }
  expect(t.phase("a")).toBe("ready");
  expect(t.stats().bytes).toBeLessThanOrEqual(8388608);
  expect(t.read("a")?.sessions[0]?.state).toBeDefined();
  expect(t.read("a")?.observationComplete).toBe(false);
  expect(t.read("a")?.reasons).toContain("capacity");
  t.shutdown();
});
test.each([128, 129])("catalogue walk page bound %i", (pages) => {
  const { t, p } = setup();
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(20000);
    p.reply("ping", null);
  }
  for (let i = 0; i < 128; i++) {
    vi.advanceTimersByTime(20);
    p.reply("listSessions", { items: [], ...(i + 1 < pages ? { nextCursor: String(i) } : {}) });
  }
  expect(t.read("a")?.catalogueComplete).toBe(pages === 128);
  expect(t.read("a")?.sessions).toHaveLength(pages === 128 ? 0 : 1);
  t.shutdown();
});
test("pagination overlay serialization work grows only with appended notifications", () => {
  vi.useFakeTimers();
  const t = createAgentTunnels();
  const p = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
  p.reply("initialize", root);
  vi.advanceTimersByTime(20);
  const marker = "overlay-work-雪😀";
  const stringify = JSON.stringify;
  let visits = 0;
  // Count actual serialization visits, including the fixture's wire encoding,
  // rather than measuring elapsed time or the number of accounting calls.
  const spy = vi.spyOn(JSON, "stringify").mockImplementation((value: unknown) =>
    stringify(value, (_key, item: unknown) => {
      if (item === marker) visits++;
      return item;
    }),
  );
  try {
    for (let i = 0; i < 64; i++) {
      p.notify("root/sessionSummaryChanged", {
        channel: "ahp-root://",
        session: summary.resource,
        changes: { title: marker },
      });
      t.stats();
      t.stats();
    }
    expect(t.phase("a")).toBe("ready");
    expect(visits).toBeLessThanOrEqual(128);
  } finally {
    spy.mockRestore();
    t.shutdown();
  }
});

test.each(["complete", "failed", "reconnected"])(
  "pagination overlay accounts exact UTF-8 bytes and resets after a %s walk",
  (ending) => {
    vi.useFakeTimers();
    const t = createAgentTunnels();
    let p = new Peer();
    t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
    p.reply("initialize", root);
    vi.advanceTimersByTime(20);
    const empty = t.stats().bytes;
    const overlay: { method: string; params: Record<string, unknown> }[] = [];
    try {
      for (const title of ["", '雪😀\n"\\', '雪😀\n"\\', "\ud800"]) {
        const n = {
          method: "root/sessionSummaryChanged",
          params: { channel: "ahp-root://", session: summary.resource, changes: { title } },
        };
        overlay.push(n);
        p.notify(n.method, n.params);
        const expected = empty + Buffer.byteLength(JSON.stringify(overlay)) - 2;
        expect(t.stats().bytes).toBe(expected);
        expect(t.stats().bytes).toBe(expected);
      }
      if (ending === "reconnected") {
        p.emit("close");
        p = new Peer();
        t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
        p.reply("reconnect", { type: "replay", actions: [], missing: [] });
        vi.advanceTimersByTime(20);
      } else {
        p.reply("listSessions", ending === "complete" ? { items: [] } : { items: "invalid" });
        expect(t.read("a")?.catalogueComplete).toBe(ending === "complete");
        const delay = ending === "complete" ? 60000 : 30000;
        for (let elapsed = 10000; elapsed <= delay; elapsed += 10000) {
          vi.advanceTimersByTime(10000);
          if (elapsed % 20000 === 0) p.reply("ping", null);
        }
      }
      expect(t.phase("a")).toBe("ready");
      expect(t.stats().bytes).toBe(empty);
      const first = overlay[0];
      if (!first) throw new Error("Missing overlay fixture notification");
      p.notify(first.method, first.params);
      expect(t.stats().bytes).toBe(
        empty + Buffer.byteLength(JSON.stringify(overlay.slice(0, 1))) - 2,
      );
    } finally {
      t.shutdown();
    }
  },
);

test.each([0, 1])(
  "pagination overlay enforces the exact shared staging byte boundary plus %i",
  (excess) => {
    vi.useFakeTimers();
    const t = createAgentTunnels();
    const p = new Peer();
    t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
    p.reply("initialize", root);
    vi.advanceTimersByTime(20);
    const empty = t.stats().bytes;
    const overlay = ["", "", ""].map(() => ({
      method: "root/sessionSummaryChanged",
      params: { channel: "ahp-root://", session: summary.resource, changes: { title: "雪😀" } },
    }));
    // The shared staging budget also includes the recovery array and root actions.
    const otherStagingBytes =
      Buffer.byteLength(JSON.stringify([])) + Buffer.byteLength(JSON.stringify([[]]));
    const target = 2097152 - otherStagingBytes + excess;
    let padding = target - Buffer.byteLength(JSON.stringify(overlay));
    for (const n of overlay) {
      const size = Math.min(700000, padding);
      n.params.changes.title += "x".repeat(size);
      padding -= size;
    }
    expect(padding).toBe(0);
    expect(Buffer.byteLength(JSON.stringify(overlay))).toBe(target);
    try {
      for (const n of overlay) p.notify(n.method, n.params);
      expect(t.phase("a")).toBe("ready");
      expect(t.read("a")?.reasons.includes("capacity")).toBe(excess === 1);
      if (excess === 0) expect(t.stats().bytes).toBe(empty + target - 2);
      else expect(t.stats().bytes).toBeLessThan(empty);
      p.reply("listSessions", { items: [] });
      expect(t.read("a")?.catalogueComplete).toBe(excess === 0);
    } finally {
      t.shutdown();
    }
  },
);

test("pagination overlay count is shared and bounded at 2048 notifications", () => {
  const { t, p } = setup();
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(20000);
    p.reply("ping", null);
  }
  for (let batch = 0; batch < 22; batch++) {
    vi.advanceTimersByTime(1000);
    if (batch === 7 || batch === 15)
      p.reply("listSessions", { items: [], nextCursor: String(batch) });
    if (batch === 19) p.reply("ping", null);
    for (let i = 0; i < 96; i++) {
      p.notify("root/sessionSummaryChanged", {
        channel: "ahp-root://",
        session: summary.resource,
        changes: { title: "Updated" },
      });
      const count = batch * 96 + i + 1;
      if (count === 2048 || count === 2049)
        expect(t.read("a")?.reasons.includes("capacity")).toBe(count === 2049);
    }
  }
  expect(t.phase("a")).toBe("ready");
  expect(t.read("a")?.catalogueComplete).toBe(false);
  expect(t.read("a")?.sessions).toHaveLength(1);
  t.shutdown();
}, 15000);

test("aggregate subscriptions include pending resources and reserve no 2049th root", () => {
  vi.useFakeTimers();
  const t = createAgentTunnels();
  const items = Array.from({ length: 127 }, (_, i) => ({
    ...summary,
    resource: `ahp-session:/${i}`,
  }));
  for (let i = 0; i < 16; i++) {
    const p = new Peer();
    t.accept({ agentId: String(i), fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
    p.reply("initialize", root);
    vi.advanceTimersByTime(20);
    p.reply("listSessions", { items });
    for (const s of items) t.interest(String(i), s.resource);
  }
  expect(t.stats().subscriptions).toBe(2048);
  const excess = new Peer();
  t.accept({ agentId: "excess", fingerprint: "f", expiresAt: Date.now() + 600000 }, excess);
  expect(t.phase("excess")).toBeUndefined();
  expect(t.stats().subscriptions).toBe(2048);
  t.disable("0");
  expect(t.stats().subscriptions).toBe(1920);
  const next = new Peer();
  t.accept({ agentId: "next", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
  next.reply("initialize", root);
  expect(t.phase("next")).toBe("ready");
  t.shutdown();
}, 30000);
test("64 MiB aggregate byte boundary releases excess registration and preserves others", () => {
  vi.useFakeTimers();
  const t = createAgentTunnels();
  let last = new Peer();
  for (let i = 0; i < 11; i++) {
    const p = new Peer();
    last = p;
    t.accept({ agentId: String(i), fingerprint: "f", expiresAt: Date.now() + 600000 }, p);
    p.reply("initialize", root);
    vi.advanceTimersByTime(20);
    p.reply("listSessions", { items: [] });
    if (i < 10)
      for (let j = 0; j < 8; j++)
        p.notify("root/sessionAdded", {
          channel: "ahp-root://",
          summary: {
            ...summary,
            resource: `ahp-session:/${j}`,
            _meta: { opaque: "x".repeat(800000) },
          },
        });
  }
  let size = 0;
  let key = "";
  for (let i = 0; t.stats().bytes < 67108864; i++) {
    key = `ahp-session:/filler${i}`;
    last.notify("root/sessionAdded", {
      channel: "ahp-root://",
      summary: { ...summary, resource: key, _meta: { opaque: "" } },
    });
    size = Math.min(800000, 67108864 - t.stats().bytes);
    expect(size).toBeGreaterThanOrEqual(0);
    last.notify("root/sessionSummaryChanged", {
      channel: "ahp-root://",
      session: key,
      changes: { _meta: { opaque: "x".repeat(size) } },
    });
  }
  expect(t.stats().bytes).toBe(67108864);
  last.notify("root/sessionSummaryChanged", {
    channel: "ahp-root://",
    session: key,
    changes: { _meta: { opaque: "x".repeat(size + 1) } },
  });
  expect(t.phase("10")).toBeUndefined();
  expect(t.phase("0")).toBe("ready");
  expect(t.stats().bytes).toBeLessThan(67108864);
  t.shutdown();
}, 30000);

test("remove and re-add probes a new incarnation without re-probing an unchanged idle one", () => {
  const item = { ...summary, chats: undefined };
  const { t, p } = setup([item]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, { ...sessionState, chats: [] });
  vi.advanceTimersByTime(100);
  expect(p.sent.filter((r) => r.method === "subscribe")).toHaveLength(1);
  p.notify("root/sessionRemoved", { channel: "ahp-root://", session: summary.resource });
  p.notify("root/sessionAdded", { channel: "ahp-root://", summary: item });
  vi.advanceTimersByTime(20);
  expect(p.sent.filter((r) => r.method === "subscribe")).toHaveLength(2);
  t.shutdown();
});

test("opaque pagination cursors share the retained byte budget", () => {
  const { t, p } = setup();
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(20000);
    p.reply("ping", null);
  }
  for (let i = 0; i < 11; i++) {
    vi.advanceTimersByTime(20);
    p.reply("listSessions", { items: [], nextCursor: String(i) + "x".repeat(800000) });
  }
  vi.advanceTimersByTime(20);
  expect(p.sent.filter((r) => r.method === "listSessions")).toHaveLength(12);
  expect(t.phase("a")).toBe("ready");
  expect(t.read("a")?.reasons).toContain("capacity");
  expect(t.stats().bytes).toBeLessThan(8388608);
  t.shutdown();
});

test("refresh cannot change immutable identity fields without removal", () => {
  const { t, p } = setup();
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(20000);
    p.reply("ping", null);
  }
  vi.advanceTimersByTime(20);
  p.reply("listSessions", { items: [{ ...summary, provider: "changed" }] });
  expect(t.read("a")?.catalogueComplete).toBe(false);
  expect(t.read("a")?.sessions[0]?.summary.provider).toBe("p");
  t.shutdown();
});

// Recovery seam regressions use public observations and outbound requests only.
test.each(["parent-first", "child-first", "snapshot"])(
  "missing recovery resources stay absent until fresh discovery: %s",
  (mode) => {
    const { t, p } = setup([{ ...summary, chats: undefined }]);
    vi.advanceTimersByTime(20);
    snapshotReply(p, summary.resource, sessionState);
    vi.advanceTimersByTime(20);
    snapshotReply(p, member.resource, chatState);
    p.emit("close");
    const next = new Peer();
    t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
    next.reply(
      "reconnect",
      mode === "snapshot"
        ? {
            type: "snapshot",
            snapshots: [{ resource: "ahp-root://", fromSeq: 20, state: { agents: [] } }],
          }
        : {
            type: "replay",
            actions: [],
            missing:
              mode === "parent-first"
                ? [summary.resource, member.resource]
                : [member.resource, summary.resource],
          },
    );
    expect(t.phase("a")).toBe("ready");
    expect(t.read("a")?.sessions[0]?.state).toBeUndefined();
    vi.advanceTimersByTime(50);
    expect(next.sent.filter((r) => r.method === "subscribe")).toEqual([]);
    next.reply("listSessions", { items: [] });
    expect(t.read("a")?.sessions).toEqual([]);
    next.emit("close");
    const final = new Peer();
    t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, final);
    expect(final.sent[0]?.params.subscriptions).toEqual(["ahp-root://"]);
    t.shutdown();
  },
);

test("recovery catalogue overlay precedes stale pages without reviving removed resources", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  p.emit("close");
  const next = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
  next.notify("root/sessionRemoved", { channel: "ahp-root://", session: summary.resource });
  next.reply("reconnect", { type: "replay", actions: [], missing: [] });
  vi.advanceTimersByTime(50);
  next.reply("listSessions", { items: [{ ...summary, chats: undefined }] });
  expect(t.read("a")?.sessions).toEqual([]);
  vi.advanceTimersByTime(50);
  expect(next.sent.filter((r) => r.method === "subscribe")).toEqual([]);
  t.shutdown();
});

test("capability updates preserve chat provider identity and recompute separate facts", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  const backend = {
    provider: "override",
    displayName: "Override",
    description: "",
    models: [],
    capabilities: { multipleChats: {} },
  };
  action(p, "ahp-root://", 1, { type: "root/agentsChanged", agents: [backend] });
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, {
    ...sessionState,
    chats: [{ ...member, provider: "override" }],
  });
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, {
    ...chatState,
    provider: "override",
    interactivity: "read-only",
  });
  expect(t.read("a")?.sessions[0]?.chats[0]).toMatchObject({
    history: { available: true },
    observation: { available: true },
    continuation: { available: false, reason: "read-only" },
    capabilities: { multipleChats: true, multipleWorkingDirectories: false },
  });
  action(p, summary.resource, 2, {
    type: "session/chatUpdated",
    chat: member.resource,
    changes: {
      provider: "forged",
      resource: "ahp-chat:/forged",
      title: "Updated",
      interactivity: "full",
    },
  });
  expect(t.read("a")?.sessions[0]?.state?.chats[0]).toMatchObject({
    provider: "override",
    resource: member.resource,
    title: "Updated",
  });
  expect(t.read("a")?.sessions[0]?.chats[0]?.continuation.reason).toBe("eligible");
  action(p, "ahp-root://", 3, { type: "root/agentsChanged", agents: [] });
  expect(t.read("a")?.sessions[0]?.chats[0]?.continuation.reason).toBe("provider-unavailable");
  action(p, summary.resource, 4, {
    type: "session/chatUpdated",
    chat: member.resource,
    changes: { interactivity: "hidden" },
  });
  expect(t.read("a")?.sessions[0]?.chats[0]).toMatchObject({
    history: { available: false },
    observation: { available: false },
    continuation: { reason: "hidden" },
  });
  t.shutdown();
});

const seamTool = {
  toolCallId: "tool",
  toolName: "fixture",
  displayName: "Fixture",
  invocationMessage: "Synthetic",
};
const seamPending = [
  {
    id: "question",
    chat: member.resource,
    kind: "chatInput",
    request: {
      id: "question-request",
      questions: [{ id: "q", kind: "text", message: "Question" }],
    },
  },
  {
    id: "approval",
    chat: member.resource,
    kind: "toolConfirmation",
    turnId: "t",
    toolCall: { ...seamTool, status: "pending-confirmation" },
  },
  {
    id: "result",
    chat: member.resource,
    kind: "toolConfirmation",
    turnId: "t",
    toolCall: {
      ...seamTool,
      status: "pending-result-confirmation",
      confirmed: "not-needed",
      success: true,
      pastTenseMessage: "Done",
    },
  },
  {
    id: "authentication",
    chat: member.resource,
    kind: "toolAuthentication",
    turnId: "t",
    toolCall: {
      ...seamTool,
      status: "auth-required",
      confirmed: "not-needed",
      contributor: { kind: "mcp", customizationId: "server" },
      auth: { reason: "required", resource: { resource: "https://synthetic.invalid" } },
    },
  },
  {
    id: "delegation",
    chat: member.resource,
    kind: "toolClientExecution",
    turnId: "t",
    clientId: "owner",
    toolCall: {
      ...seamTool,
      status: "running",
      confirmed: "not-needed",
      contributor: { kind: "client", clientId: "owner" },
    },
  },
];
test.each(seamPending)(
  "replacement drops pending $id and suppresses stale buffered sets",
  (request) => {
    const { t, p } = setup([{ ...summary, chats: undefined }]);
    vi.advanceTimersByTime(20);
    snapshotReply(p, summary.resource, { ...sessionState, inputNeeded: [request] });
    vi.advanceTimersByTime(20);
    snapshotReply(p, member.resource, chatState);
    expect(t.read("a")?.sessions[0]?.state?.inputNeeded).toEqual([request]);
    p.emit("close");
    expect(t.read("a")?.sessions[0]?.freshness).toBe("stale");
    const next = new Peer();
    t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
    action(next, summary.resource, 4, { type: "session/inputNeededSet", request });
    next.reply("reconnect", {
      type: "snapshot",
      snapshots: [
        { resource: "ahp-root://", fromSeq: 9, state: { agents: [] } },
        { resource: summary.resource, fromSeq: 5, state: sessionState },
        { resource: member.resource, fromSeq: 7, state: chatState },
      ],
    });
    expect(t.read("a")?.sessions[0]?.state?.inputNeeded).toBeUndefined();
    action(next, summary.resource, 10, { type: "session/inputNeededSet", request });
    expect(t.read("a")?.sessions[0]?.state?.inputNeeded).toEqual([request]);
    action(next, summary.resource, 11, { type: "session/inputNeededRemoved", id: request.id });
    expect(t.read("a")?.sessions[0]?.state?.inputNeeded).toEqual([]);
    next.emit("close");
    const final = new Peer();
    t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, final);
    expect(final.sent[0]?.params.lastSeenServerSeq).toBe(7);
    expect(final.sent[0]?.params.subscriptions).toEqual([
      "ahp-root://",
      summary.resource,
      member.resource,
    ]);
    t.shutdown();
  },
);

test("ordered replay suppresses echoes per resource while the global floor stays conservative", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  const delta = (serverSeq: number, content: string) => ({
    channel: member.resource,
    serverSeq,
    action: { type: "chat/delta", turnId: "t", partId: "part", content },
  });
  p.notify("action", delta(2, "b"));
  p.emit("close");
  const next = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
  expect(next.sent[0]?.params.lastSeenServerSeq).toBe(0);
  next.notify("action", delta(11, "d"));
  next.reply("reconnect", {
    type: "replay",
    missing: [],
    actions: [
      delta(2, "b"),
      delta(5, "c"),
      delta(5, "c"),
      {
        ...delta(8, "rejected"),
        origin: { clientId: "owner", clientSeq: 1 },
        rejectionReason: "rejected",
      },
    ],
  });
  expect(t.read("a")?.sessions[0]?.chats[0]?.state?.activeTurn?.responseParts[0]?.content).toBe(
    "abcd",
  );
  action(next, "ahp-root://", 12, { type: "root/agentsChanged", agents: [] });
  action(next, summary.resource, 13, { type: "session/titleChanged", title: "Updated" });
  next.emit("close");
  const final = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, final);
  expect(final.sent[0]?.params.lastSeenServerSeq).toBe(11);
  t.shutdown();
});

test("revoking one registration preserves another's exact active state and resume identity", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  const other = new Peer();
  t.accept({ agentId: "b", fingerprint: "f", expiresAt: Date.now() + 600000 }, other);
  other.reply("initialize", root);
  vi.advanceTimersByTime(20);
  other.reply("listSessions", { items: [{ ...summary, chats: undefined }] });
  vi.advanceTimersByTime(20);
  snapshotReply(other, summary.resource, sessionState);
  vi.advanceTimersByTime(20);
  snapshotReply(other, member.resource, chatState);
  t.disable("a");
  action(other, member.resource, 3, {
    type: "chat/delta",
    turnId: "t",
    partId: "part",
    content: "other-only",
  });
  expect(t.read("a")).toBeUndefined();
  expect(t.read("b")?.sessions[0]?.chats[0]?.state?.activeTurn?.responseParts[0]?.content).toBe(
    "aother-only",
  );
  other.emit("close");
  const next = new Peer();
  t.accept({ agentId: "b", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
  expect(next.sent[0]?.params).toMatchObject({
    clientId: other.sent[0]?.params.clientId,
    lastSeenServerSeq: 0,
    subscriptions: ["ahp-root://", summary.resource, member.resource],
  });
  t.shutdown();
});

test("omitted chat resumes only after fresh discovery revalidates demand", () => {
  const activeMember = { ...member, status: 8 };
  const item = { ...summary, chats: [activeMember] };
  const { t, p } = setup([item]);
  vi.advanceTimersByTime(20);
  snapshotReply(p, summary.resource, { ...sessionState, chats: [activeMember] });
  vi.advanceTimersByTime(20);
  snapshotReply(p, member.resource, chatState);
  p.emit("close");
  const next = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
  next.reply("reconnect", {
    type: "snapshot",
    snapshots: [
      { resource: "ahp-root://", fromSeq: 20, state: { agents: [] } },
      { resource: summary.resource, fromSeq: 5, state: { ...sessionState, chats: [activeMember] } },
    ],
  });
  vi.advanceTimersByTime(50);
  expect(next.sent.filter((r) => r.method === "subscribe")).toEqual([]);
  expect(t.read("a")?.sessions[0]?.chats[0]?.state).toBeUndefined();
  next.reply("listSessions", { items: [item] });
  vi.advanceTimersByTime(20);
  expect(next.sent.filter((r) => r.method === "subscribe").map((r) => r.params.channel)).toEqual([
    member.resource,
  ]);
  snapshotReply(next, member.resource, chatState, 21);
  expect(t.read("a")?.sessions[0]?.chats[0]?.freshness).toBe("current");
  t.shutdown();
});

test("recovery still rejects missing resources outside the requested subscription set", () => {
  const { t, p } = setup();
  p.emit("close");
  const next = new Peer();
  t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
  next.reply("reconnect", { type: "replay", actions: [], missing: ["ahp-chat:/unsolicited"] });
  expect(t.phase("a")).toBeUndefined();
  expect(t.read("a")?.freshness).not.toBe("current");
  t.shutdown();
});

// Review regressions use method-correlated replies and synthetic time only.
function serviceReviewPeer(
  p: Peer,
  items: unknown[],
  stateFor: (resource: string) => unknown,
): (milliseconds: number) => void {
  const firstSubscribe = p.sent.findIndex((request) => request.method === "subscribe");
  let consumed = firstSubscribe < 0 ? p.sent.length : firstSubscribe;
  return (milliseconds) => {
    for (let elapsed = 0; elapsed < milliseconds; elapsed += 20) {
      vi.advanceTimersByTime(20);
      while (consumed < p.sent.length) {
        const request = p.sent[consumed++];
        if (!request) throw new Error("Missing fixture request");
        let result: unknown;
        if (request.method === "listSessions") result = { items };
        else if (request.method === "ping") result = null;
        else if (request.method === "subscribe") {
          const resource = request.params.channel;
          if (typeof resource !== "string") throw new Error("Missing resource");
          result = { snapshot: { resource, fromSeq: 0, state: stateFor(resource) } };
        } else continue;
        p.emit(
          "message",
          Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: request.id, result })),
          false,
        );
      }
    }
  };
}

test("review P1: replay remove/re-add discards the old incarnation and its handle", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  try {
    vi.advanceTimersByTime(20);
    snapshotReply(p, summary.resource, sessionState);
    vi.advanceTimersByTime(20);
    snapshotReply(p, member.resource, chatState);
    const old = t.interest("a", summary.resource, member.resource);
    expect(old).toBeDefined();
    p.emit("close");
    const next = new Peer();
    t.accept({ agentId: "a", fingerprint: "f", expiresAt: Date.now() + 600000 }, next);
    next.reply("reconnect", {
      type: "replay",
      missing: [],
      actions: [
        {
          channel: summary.resource,
          serverSeq: 1,
          action: { type: "session/chatRemoved", chat: member.resource },
        },
        {
          channel: summary.resource,
          serverSeq: 2,
          action: { type: "session/chatAdded", summary: member },
        },
      ],
    });
    expect(t.read("a")?.sessions[0]?.chats[0]?.state).toBeUndefined();
    expect(t.read("a")?.sessions[0]?.chats[0]?.freshness).toBe("stale");
    vi.advanceTimersByTime(20);
    next.reply("listSessions", { items: [{ ...summary, status: 8, chats: [member] }] });
    const fresh = t.interest("a", summary.resource, member.resource);
    expect(fresh).toBeDefined();
    vi.advanceTimersByTime(100);
    snapshotReply(next, member.resource, { ...member, turns: [] }, 3);
    old?.dispose();
    expect(t.read("a")?.sessions[0]?.chats[0]?.freshness).toBe("current");
    fresh?.dispose();
    expect(t.read("a")?.sessions[0]?.chats[0]?.state).toBeUndefined();
  } finally {
    t.shutdown();
  }
  expect(vi.getTimerCount()).toBe(0);
});

test("review P1: unknown parents and many idle children make bounded fair probe progress", () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    ...summary,
    resource: `ahp-session:/fair-${i}`,
    chats: undefined,
  }));
  const { t, p } = setup(items);
  const visited = new Set<string>();
  const service = serviceReviewPeer(p, items, (resource) => {
    visited.add(resource);
    if (resource.startsWith("ahp-session:"))
      return {
        ...sessionState,
        chats: Array.from({ length: 4 }, (_, j) => ({
          ...member,
          resource: `${resource.replace("session", "chat")}-${j}`,
        })),
      };
    return {
      ...member,
      resource,
      turns: [],
      ...(resource.endsWith("-3") ? { activeTurn: chatState.activeTurn } : {}),
    };
  });
  try {
    for (let epoch = 0; epoch < 9; epoch++) {
      const before = p.sent.filter((r) => r.method === "subscribe").length;
      service(epoch === 0 ? 4000 : 60000);
      expect(p.sent.filter((r) => r.method === "subscribe").length - before).toBeLessThanOrEqual(
        16,
      );
      expect(t.stats().subscriptions).toBeLessThanOrEqual(128);
      expect(t.phase("a")).toBe("ready");
    }
    expect([...visited].filter((r) => r.startsWith("ahp-chat:"))).toHaveLength(80);
    expect(
      t
        .read("a")
        ?.sessions.flatMap((s) => s.chats)
        .filter((c) => c.state?.activeTurn),
    ).toHaveLength(20);
    const before = p.sent.length;
    service(1000);
    expect(p.sent.slice(before).filter((r) => r.method === "subscribe")).toEqual([]);
  } finally {
    t.shutdown();
  }
  expect(vi.getTimerCount()).toBe(0);
});

test.each(["resolved", "terminal", "replacement"])(
  "review P2: chat tool authentication blocks continuation until %s",
  (ending) => {
    const { t, p } = setup([{ ...summary, chats: undefined }]);
    try {
      vi.advanceTimersByTime(20);
      snapshotReply(p, summary.resource, sessionState);
      vi.advanceTimersByTime(20);
      snapshotReply(p, member.resource, chatState);
      const handle = t.interest("a", summary.resource, member.resource);
      expect(handle).toBeDefined();
      action(p, "ahp-root://", 1, {
        type: "root/agentsChanged",
        agents: [{ provider: "p", displayName: "P", description: "", models: [] }],
      });
      action(p, member.resource, 2, {
        type: "chat/toolCallStart",
        turnId: "t",
        toolCallId: "tool",
        toolName: "tool",
        displayName: "Tool",
        contributor: { kind: "mcp", customizationId: "mcp" },
      });
      action(p, member.resource, 3, {
        type: "chat/toolCallReady",
        turnId: "t",
        toolCallId: "tool",
        invocationMessage: "Run",
        confirmed: "not-needed",
      });
      action(p, member.resource, 4, {
        type: "chat/toolCallAuthRequired",
        turnId: "t",
        toolCallId: "tool",
        auth: { reason: "required", resource: { resource: "synthetic" } },
      });
      expect(t.read("a")?.sessions[0]?.chats[0]?.continuation).toEqual({
        available: false,
        reason: "authentication",
      });
      action(
        p,
        member.resource,
        5,
        ending === "resolved"
          ? {
              type: "chat/toolCallAuthResolved",
              turnId: "t",
              toolCallId: "tool",
            }
          : ending === "terminal"
            ? {
                type: "chat/turnComplete",
                turnId: "t",
                duration: 1,
              }
            : {
                type: "chat/turnStarted",
                turnId: "replacement",
                startedAt: "now",
                message: { text: "Next", origin: { kind: "user" } },
              },
      );
      expect(t.read("a")?.sessions[0]?.chats[0]?.continuation.available).toBe(true);
    } finally {
      t.shutdown();
    }
  },
);

test("review P2: formerly active idle interests yield capacity to new activity", () => {
  const items = Array.from({ length: 128 }, (_, i) => ({
    ...summary,
    resource: `ahp-session:/priority-${i}`,
    status: i < 127 ? 8 : 1,
  }));
  const { t, p } = setup(items);
  const service = serviceReviewPeer(p, items, () => ({ ...sessionState, chats: [] }));
  try {
    service(4000);
    const handles = items.slice(0, 127).map((s) => t.interest("a", s.resource));
    expect(handles.every(Boolean)).toBe(true);
    for (const s of items.slice(0, 127)) {
      service(20);
      p.notify("root/sessionSummaryChanged", {
        channel: "ahp-root://",
        session: s.resource,
        changes: { status: 1 },
      });
    }
    p.notify("root/sessionSummaryChanged", {
      channel: "ahp-root://",
      session: items[127]?.resource,
      changes: { status: 8 },
    });
    service(100);
    expect(
      p.sent.some((r) => r.method === "subscribe" && r.params.channel === items[127]?.resource),
    ).toBe(true);
    expect(t.stats().subscriptions).toBe(128);
    expect(t.phase("a")).toBe("ready");
  } finally {
    t.shutdown();
  }
});

test.each(["session", "chat"])(
  "review follow-up: rejects contradictory %s provider identity",
  (kind) => {
    const { t, p } = setup([{ ...summary, chats: undefined }]);
    try {
      vi.advanceTimersByTime(20);
      snapshotReply(p, summary.resource, {
        ...sessionState,
        provider: kind === "session" ? "contradiction" : "p",
      });
      if (kind === "session") {
        expect(t.read("a")?.sessions[0]?.state).toBeUndefined();
      } else {
        vi.advanceTimersByTime(20);
        snapshotReply(p, member.resource, { ...chatState, provider: "contradiction" });
        expect(t.read("a")?.sessions[0]?.chats[0]?.state).toBeUndefined();
      }
    } finally {
      t.shutdown();
    }
  },
);

test("review follow-up: replay reserves cloned state before exceeding shared memory capacity", () => {
  vi.useFakeTimers();
  const c = createObservationContext("memory", (counts) => counts.bytes <= 1100000);
  const p = new Peer();
  const failures: string[] = [];
  let connection = c.connect(
    p,
    () => true,
    () => {},
    (reason) => failures.push(reason),
  );
  try {
    p.reply("initialize", root);
    vi.advanceTimersByTime(20);
    p.reply("listSessions", { items: [{ ...summary, chats: undefined }] });
    vi.advanceTimersByTime(20);
    snapshotReply(p, summary.resource, sessionState);
    vi.advanceTimersByTime(20);
    snapshotReply(p, member.resource, {
      ...chatState,
      activeTurn: {
        ...chatState.activeTurn,
        responseParts: [{ kind: "markdown", id: "part", content: "x".repeat(700000) }],
      },
    });
    expect(c.read().sessions[0]?.chats[0]?.freshness).toBe("current");
    connection.dispose();
    const next = new Peer();
    connection = c.connect(
      next,
      () => true,
      () => {},
      (reason) => failures.push(reason),
    );
    next.reply("reconnect", {
      type: "replay",
      missing: [],
      actions: [
        {
          channel: member.resource,
          serverSeq: 1,
          action: { type: "chat/delta", turnId: "t", partId: "part", content: "more" },
        },
      ],
    });
    expect(failures).toEqual(["protocol"]);
    expect(c.read().freshness).not.toBe("current");
  } finally {
    connection.dispose();
    c.revoke();
  }
  expect(vi.getTimerCount()).toBe(0);
});

test.each(["active", "pending"])(
  "review regression: demotion preserves %s descendants and their parent",
  (kind) => {
    const parent = "ahp-session:/protected-0";
    const items = Array.from({ length: 127 }, (_, i) => ({
      ...summary,
      resource: `ahp-session:/protected-${i}`,
      status: i < 126 ? 8 : 1,
      chats: i === 0 ? [{ ...member, status: 8 }] : [],
    }));
    const { t, p } = setup(items);
    const service = serviceReviewPeer(p, items, (resource) =>
      resource === member.resource
        ? {
            ...member,
            turns: [],
            ...(kind === "active" ? { activeTurn: chatState.activeTurn } : {}),
          }
        : {
            ...sessionState,
            chats: resource === parent ? [{ ...member, status: 8 }] : [],
            ...(resource === parent && kind === "pending"
              ? {
                  inputNeeded: [
                    {
                      id: "input",
                      chat: member.resource,
                      kind: "chatInput",
                      request: { id: "request" },
                    },
                  ],
                }
              : {}),
          },
    );
    try {
      service(4000);
      const handles = items.slice(0, 126).map((s) => t.interest("a", s.resource));
      expect(handles.every(Boolean)).toBe(true);
      expect(t.stats().subscriptions).toBe(128);
      action(p, parent, 1, {
        type: "session/chatUpdated",
        chat: member.resource,
        changes: { status: 1 },
      });
      for (const s of items.slice(0, 126)) {
        service(20);
        p.notify("root/sessionSummaryChanged", {
          channel: "ahp-root://",
          session: s.resource,
          changes: { status: 1, ...(s.resource === parent ? { chats: [member] } : {}) },
        });
      }
      p.notify("root/sessionSummaryChanged", {
        channel: "ahp-root://",
        session: items[126]?.resource,
        changes: { status: 8 },
      });
      service(100);
      expect(
        p.sent.some((r) => r.method === "subscribe" && r.params.channel === items[126]?.resource),
      ).toBe(true);
      expect(
        p.sent.filter(
          (r) =>
            r.method === "unsubscribe" &&
            [parent, member.resource].includes(String(r.params.channel)),
        ),
      ).toEqual([]);
      expect(
        t.read("a")?.sessions.find((s) => s.summary.resource === parent)?.chats[0]?.freshness,
      ).toBe("current");
      expect(t.stats().subscriptions).toBe(128);
    } finally {
      t.shutdown();
    }
    expect(vi.getTimerCount()).toBe(0);
  },
);

test("review regression: failed replay does not commit removal or invalidate the old handle", () => {
  vi.useFakeTimers();
  const c = createObservationContext("atomic", () => true);
  const p = new Peer();
  const failures: string[] = [];
  let connection = c.connect(
    p,
    () => true,
    () => {},
    (reason) => failures.push(reason),
  );
  try {
    p.reply("initialize", root);
    vi.advanceTimersByTime(20);
    p.reply("listSessions", { items: [{ ...summary, chats: undefined }] });
    vi.advanceTimersByTime(20);
    snapshotReply(p, summary.resource, sessionState);
    const handle = c.interest(summary.resource, member.resource);
    vi.advanceTimersByTime(20);
    snapshotReply(p, member.resource, { ...member, turns: [] });
    expect(handle).toBeDefined();
    connection.dispose();
    const next = new Peer();
    connection = c.connect(
      next,
      () => true,
      () => {},
      (reason) => failures.push(reason),
    );
    next.reply("reconnect", {
      type: "replay",
      missing: [],
      actions: [
        {
          channel: summary.resource,
          serverSeq: 1,
          action: { type: "session/chatRemoved", chat: member.resource },
        },
        {
          channel: summary.resource,
          serverSeq: 2,
          action: { type: "session/chatAdded", summary: member },
        },
        { channel: summary.resource, serverSeq: 3, action: { type: "session/unsupported" } },
      ],
    });
    expect(failures).toEqual(["protocol"]);
    expect(c.read().sessions[0]?.chats[0]?.state).toMatchObject({ resource: member.resource });
    expect(c.read().freshness).not.toBe("current");
    handle?.dispose();
  } finally {
    connection.dispose();
    c.revoke();
  }
  expect(vi.getTimerCount()).toBe(0);
});

test("review identity regression: refreshed membership cannot retain a contradictory chat provider", () => {
  const { t, p } = setup([{ ...summary, chats: undefined }]);
  try {
    vi.advanceTimersByTime(20);
    snapshotReply(p, summary.resource, sessionState);
    vi.advanceTimersByTime(20);
    snapshotReply(p, member.resource, chatState);
    action(p, summary.resource, 1, { type: "session/unknown" });
    vi.advanceTimersByTime(20);
    snapshotReply(
      p,
      summary.resource,
      { ...sessionState, chats: [{ ...member, provider: "replacement" }] },
      2,
    );
    expect(t.read("a")?.sessions[0]?.chats[0]?.state).toBeUndefined();
  } finally {
    t.shutdown();
  }
});

for (const path of ["session interest", "session removal", "chat interest"] as const)
  for (const late of [false, true])
    test(`paced cleanup precedes renewed ${path}, late reply ${late}`, () => {
      const { t, p } = setup([{ ...summary, chats: [member] }]);
      try {
        const parent = t.interest("a", summary.resource);
        expect(parent).toBeDefined();
        let handle = parent;
        let resource = summary.resource;
        let state: Record<string, unknown> = { ...sessionState, chats: [] };
        if (path === "chat interest") {
          snapshotReply(p, summary.resource, sessionState);
          handle = t.interest("a", summary.resource, member.resource);
          expect(handle).toBeDefined();
          resource = member.resource;
          state = { ...member, turns: [] };
          vi.advanceTimersByTime(10);
        }
        const old = p.sent.at(-1);
        expect(old).toMatchObject({ method: "subscribe", params: { channel: resource } });
        if (!late) snapshotReply(p, resource, state);
        if (path === "session removal") {
          p.notify("root/sessionRemoved", { channel: "ahp-root://", session: resource });
          p.notify("root/sessionAdded", {
            channel: "ahp-root://",
            summary: { ...summary, chats: [member] },
          });
        } else handle?.dispose();
        const renewed = t.interest(
          "a",
          summary.resource,
          path === "chat interest" ? member.resource : undefined,
        );
        expect(renewed).toBeDefined();
        vi.advanceTimersByTime(30);
        expect(p.sent.filter((r) => r.params.channel === resource).map((r) => r.method)).toEqual([
          "subscribe",
          "unsubscribe",
          "subscribe",
        ]);
        snapshotReply(p, resource, state);
        if (late) {
          p.emit(
            "message",
            Buffer.from(
              JSON.stringify({
                jsonrpc: "2.0",
                id: old?.id,
                result: {
                  snapshot: { resource, fromSeq: 0, state: { ...state, title: "Obsolete" } },
                },
              }),
            ),
            false,
          );
          vi.advanceTimersByTime(30);
          expect(
            p.sent.filter((r) => r.params.channel === resource && r.method === "unsubscribe"),
          ).toHaveLength(1);
        }
        const observed = t.read("a")?.sessions[0];
        expect(
          path === "chat interest" ? observed?.chats[0]?.state : observed?.state,
        ).toMatchObject(state);
        renewed?.dispose();
      } finally {
        t.shutdown();
      }
    });

for (const kind of ["session", "chat"] as const)
  test(`resynchronizing a ${kind} retires its previous wire subscription`, () => {
    const { t, p } = setup([{ ...summary, chats: [member] }]);
    try {
      t.interest("a", summary.resource);
      snapshotReply(p, summary.resource, sessionState);
      const resource = kind === "session" ? summary.resource : member.resource;
      if (kind === "chat") {
        t.interest("a", summary.resource, member.resource);
        vi.advanceTimersByTime(10);
        snapshotReply(p, member.resource, { ...member, turns: [] });
      }
      action(p, resource, 1, { type: `${kind}/unknown` });
      vi.advanceTimersByTime(30);
      expect(p.sent.filter((r) => r.params.channel === resource).map((r) => r.method)).toEqual([
        "subscribe",
        "unsubscribe",
        "subscribe",
      ]);
    } finally {
      t.shutdown();
    }
  });

test("refresh retires an unavailable subscription after the resync budget is exhausted", () => {
  const { t, p } = setup([{ ...summary, chats: [member] }]);
  try {
    t.interest("a", summary.resource);
    snapshotReply(p, summary.resource, { ...sessionState, chats: [] });
    for (let seq = 1; seq <= 3; seq++) {
      action(p, summary.resource, seq, { type: "session/unknown" });
      vi.advanceTimersByTime(30);
      if (seq < 3) snapshotReply(p, summary.resource, { ...sessionState, chats: [] }, seq);
    }
    for (let i = 0; i < 3; i++) {
      vi.advanceTimersByTime(20000);
      p.reply("ping", null);
    }
    vi.advanceTimersByTime(30);
    p.reply("listSessions", { items: [{ ...summary, chats: [member] }] });
    vi.advanceTimersByTime(30);
    expect(
      p.sent.filter((r) => r.params.channel === summary.resource).map((r) => r.method),
    ).toEqual([
      "subscribe",
      "unsubscribe",
      "subscribe",
      "unsubscribe",
      "subscribe",
      "unsubscribe",
      "subscribe",
    ]);
  } finally {
    t.shutdown();
  }
});
