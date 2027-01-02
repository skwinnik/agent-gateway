import { test, expect, onTestFinished, vi } from "vite-plus/test";
import { fragmentRecord, type DebugControl, type DebugScope } from "@agent-gateway/protocol";
import { Coordinator } from "./coordinator";
import { Store } from "./store";
import type { DebugEvent } from "./debug-contract";

function fixture() {
  const db = new Store(":memory:");
  const { daemonId, token } = db.create("test");
  const identity = { ...db.authenticate(db.redeem(token)), instanceId: crypto.randomUUID() };
  const agent = db.history.createAgent({
    daemonId,
    name: "A",
    instructions: { mode: "append", text: "Original" },
    runtimeId: "work",
    workspace: "/app",
  });
  const { conversationId: id } = db.history.createConversation(agent.agentId);
  const sessions = new Coordinator(db, () => true);
  const peer = {
    identity,
    assistants: true,
    send: vi.fn((_c: import("@agent-gateway/protocol").SessionCommand) => true),
    debug: vi.fn((_message: DebugControl) => true),
  };
  sessions.connected(peer);
  onTestFinished(() => {
    sessions.close();
    db.close();
  });
  function join() {
    const events: DebugEvent[] = [],
      end = vi.fn();
    const close = sessions.debug.subscribe(id, (e) => events.push(e), end);
    const command = peer.debug.mock.lastCall![0];
    if (command.method !== "debug.subscribe") throw Error();
    const { boundary: _boundary, ...scope } = command.params;
    const ready = () => sessions.debugFrame(peer, { ...command, method: "debug.ready" });
    return { scope, close, ready, events, end };
  }
  return { id, agent, db, sessions, peer, join };
}
const parts = (scope: DebugScope, turnId: string) => [
  ...fragmentRecord(scope, turnId, {
    source: "acp",
    operation: "session/update",
    phase: "notification",
    processId: crypto.randomUUID(),
    direction: "in",
    at: Date.now(),
    data: { text: "x".repeat(30000) },
  }),
];
test("watching is passive, live boundaries exclude in-flight events, and the final close detaches", () => {
  const { id, db, peer, sessions, join } = fixture();
  const a = join();
  expect(a.events).toMatchObject([{ status: "connecting" }]);
  a.ready();
  expect(a.events).toMatchObject([
    { status: "connecting" },
    { status: "live" },
    { sample: "attachment" },
  ]);
  expect(peer.send).not.toHaveBeenCalled();
  const { turn } = sessions.submit(id, crypto.randomUUID(), "hello");
  expect(db.turns.pending()).toHaveLength(1);
  const [first, second] = parts(a.scope, turn.turnId);
  sessions.debugFrame(peer, first);
  const b = join();
  b.ready();
  expect(b.scope).toEqual(a.scope);
  expect(b.events.at(-1)).toMatchObject({ turnId: turn.turnId, sample: "attachment" });
  sessions.debugFrame(peer, second);
  expect(a.events.at(-1)?.type).toBe("exchange");
  expect(b.events.at(-1)?.type).toBe("context");
  a.close();
  expect(peer.debug.mock.lastCall![0].method).toBe("debug.subscribe");
  b.close();
  expect(peer.debug.mock.lastCall![0].method).toBe("debug.unsubscribe");
  const c = join();
  c.ready();
  expect(c.scope.subscriptionId).not.toBe(a.scope.subscriptionId);
  for (const frame of parts(a.scope, turn.turnId)) sessions.debugFrame(peer, frame);
  expect(c.events.at(-1)?.type).toBe("context");
  sessions.close();
  expect(c.end).toHaveBeenCalledOnce();
  expect(peer.send).toHaveBeenCalledOnce();
});
test("environment retirement ends idle viewers without starting work", () => {
  const { db, peer, sessions, join, agent } = fixture();
  const a = join();
  a.ready();
  db.history.editAgent(agent, { daemonId: agent.daemonId, workspace: "/other", runtimeId: "work" });
  sessions.tick();
  expect(a.events.at(-1)).toMatchObject({ reason: "binding_closed" });
  expect(a.end).toHaveBeenCalledOnce();
  expect(peer.send).not.toHaveBeenCalled();
});
test("sampling follows actual sends, deduplication, queue and acknowledgements", () => {
  const { agent, id, peer, sessions, db, join } = fixture(),
    a = join();
  a.ready();
  db.history.editAgent(agent, { instructions: { mode: "replace", text: "Changed" } });
  const requestId = crypto.randomUUID();
  const { turn } = sessions.submit(id, requestId, "first");
  sessions.submit(id, requestId, "first");
  sessions.enqueue(id, { text: "second", requestId: crypto.randomUUID() });
  const sends = () =>
    a.events.filter(
      (e) =>
        e.type === "exchange" &&
        e.record.operation === "sessions.start" &&
        e.record.phase === "request",
    );
  expect(sends()).toHaveLength(1);
  expect(sends()[0]).toMatchObject({
    record: { data: { instructions: { mode: "append", text: "Original" }, text: "first" } },
  });
  expect(a.events.at(-2)).toMatchObject({
    sample: "dispatch",
    agent: { mode: "replace", text: "Changed" },
    original: { text: "Original" },
  });
  const cmd = peer.send.mock.calls[0][0];
  if (cmd.method !== "sessions.start") throw Error();
  const owner = db.turns.row(turn.turnId)!;
  sessions.receive(peer, { jsonrpc: "2.0", id: cmd.id, result: { status: "accepted", owner } });
  expect(a.events.at(-1)).toMatchObject({
    record: { rpcId: cmd.id, data: { status: "accepted" } },
  });
  const b = join();
  b.ready();
  expect(b.events.some((e) => e.type === "exchange")).toBe(false);
  sessions.receive(peer, {
    jsonrpc: "2.0",
    method: "sessions.progress",
    params: {
      owner,
      sequence: 1,
      event: { kind: "ready", session: { sessionId: "live", bindingId: crypto.randomUUID() } },
    },
  });
  sessions.receive(peer, {
    jsonrpc: "2.0",
    method: "sessions.progress",
    params: { owner, sequence: 2, event: { kind: "stopped", reason: "end_turn" } },
  });
  expect(sends()).toHaveLength(2);
  expect(sends()[1]).toMatchObject({ record: { data: { text: "second" } } });
  expect(new Set(sends().map((e) => ("turnId" in e ? e.turnId : null))).size).toBe(2);
  expect(b.events.some((e) => e.type === "exchange" && e.record.data.reason === "end_turn")).toBe(
    true,
  );
});
test("a disconnect after readiness leaves an explicit gap before manual retry", () => {
  const { peer, sessions, join } = fixture();
  const a = join();
  a.ready();
  sessions.disconnected(peer);
  expect(a.events.slice(-2)).toMatchObject([
    { type: "gap", reason: "interrupted" },
    { type: "status", status: "unavailable", reason: "daemon_unavailable" },
  ]);
  expect(a.end).toHaveBeenCalledOnce();
});
