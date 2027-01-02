import { test, expect, vi } from "vite-plus/test";
import { debugLimits, type DebugControl } from "@agent-gateway/protocol";
import { Observers } from "./debug";
const id = () => crypto.randomUUID();
const instance = { daemonId: id(), generation: 1, instanceId: id() };
const owner = { ...instance, conversationId: id(), environmentRevision: 1, turnId: id() };
const { turnId: _turnId, ...binding } = owner;
function subscribe(): DebugControl {
  return {
    jsonrpc: "2.0",
    method: "debug.subscribe",
    params: { ...binding, subscriptionId: id(), boundary: id() },
  };
}
test("a current acknowledged instance is required and expired or replaced scopes lose access", () => {
  vi.useFakeTimers();
  try {
    let online = false;
    const observers = new Observers(() => (online ? instance : undefined)),
      send = vi.fn(() => true),
      first = subscribe(),
      next = subscribe();
    observers.receive(first, send);
    online = true;
    observers.receive(
      { ...first, params: { ...first.params, instanceId: id() } } as DebugControl,
      send,
    );
    expect(send).not.toHaveBeenCalled();
    observers.receive(first, send);
    expect(observers.generation(owner)).toBe(first.params.subscriptionId);
    observers.receive(next, send);
    observers.receive(
      {
        jsonrpc: "2.0",
        method: "debug.unsubscribe",
        params: { ...binding, subscriptionId: first.params.subscriptionId },
      },
      send,
    );
    expect(observers.generation(owner)).toBe(next.params.subscriptionId);
    expect(observers.generation({ ...owner, environmentRevision: 2 })).toBeUndefined();
    vi.advanceTimersByTime(debugLimits.lease);
    expect(observers.generation(owner)).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
test("pressure drops observations and retries only a gap, never a payload", () => {
  vi.useFakeTimers();
  try {
    const observers = new Observers(() => instance);
    const send = vi.fn(() => true);
    observers.receive(subscribe(), send);
    send.mockReturnValue(false);
    const event = {
      source: "acp",
      operation: "session/update",
      phase: "notification",
      processId: id(),
      at: 1,
      direction: "in",
      data: { text: "test" },
    } as const;
    for (let i = 0; i < 100; i++) observers.emit(owner, event);
    send.mockClear().mockReturnValue(true);
    vi.advanceTimersByTime(200);
    expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ method: "debug.gap" }));
    observers.clear();
    observers.emit(owner, event);
    expect(send).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
