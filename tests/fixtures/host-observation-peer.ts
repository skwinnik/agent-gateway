import assert from "node:assert/strict";
import type { PeerConnection } from "./host-tunnel-peer.ts";
import { record, until } from "./host-tunnel-process.ts";

export const rootURI = "ahp-root://";
export type TimedMessage = { at: number; bytes: number; message: Record<string, unknown> };
export type ObservationClient = {
  sent: TimedMessage[];
  request(method: string, params: Record<string, unknown>): Promise<unknown>;
  notify(method: string, params: Record<string, unknown>): Promise<void>;
  heartbeat(): Promise<void>;
};
// Independent client with one paced FIFO for ordinary traffic and heartbeats.
// IDs correlate responses; notifications never occupy a response slot.
export function observationClient(connection: PeerConnection): ObservationClient {
  let sequence = 0;
  let queue: Promise<void> = Promise.resolve();
  let lastSent = -Infinity;
  const sent: TimedMessage[] = [];
  const send = (message: Record<string, unknown>): Promise<void> => {
    const next = queue.then(async () => {
      const remaining = lastSent + 20 - performance.now();
      if (remaining > 0) await new Promise<void>((resolve) => setTimeout(resolve, remaining));
      assert.equal(connection.socket.readyState, 1, "Open authenticated peer");
      const text = JSON.stringify(message);
      assert.ok(Buffer.byteLength(text) <= 1048576);
      lastSent = performance.now();
      sent.push({ at: lastSent, bytes: Buffer.byteLength(text), message });
      connection.socket.send(text);
    });
    queue = next;
    return next;
  };
  const request = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    const id = `observe-${++sequence}`;
    const started = performance.now();
    await send({ jsonrpc: "2.0", id, method, params });
    await until(
      () => connection.replies.some((reply) => reply.id === id),
      `correlated ${method}`,
      4500,
    );
    assert.ok(performance.now() - started < 5000, "Queue-inclusive request deadline");
    const response = connection.replies.find((reply) => reply.id === id);
    assert.ok(response);
    return response;
  };
  return {
    sent,
    request,
    notify: (method, params) => send({ jsonrpc: "2.0", method, params }),
    async heartbeat() {
      const response = await request("ping", { channel: rootURI });
      assert.ok(record(response));
      assert.equal(response.result, null);
    },
  };
}
export function result(value: unknown): Record<string, unknown> {
  assert.ok(
    record(value) && !value.error && record(value.result),
    "Successful correlated AHP result",
  );
  return value.result;
}
export function snapshots(value: unknown): Record<string, unknown>[] {
  const output = result(value);
  assert.ok(Array.isArray(output.snapshots));
  const items: unknown[] = output.snapshots;
  assert.ok(items.every(record));
  return items;
}
export function snapshotState(value: unknown, channel: string): Record<string, unknown> {
  assert.ok(record(value) && value.resource === channel && record(value.state));
  assert.ok(typeof value.fromSeq === "number" && Number.isSafeInteger(value.fromSeq));
  return value.state;
}
export function assertPacing(
  messages: readonly TimedMessage[],
  label: string,
  heartbeatIds: ReadonlySet<unknown> = new Set(),
): void {
  for (let index = 0; index < messages.length; index++) {
    const current = messages[index];
    assert.ok(current.bytes <= 1048576, `${label}: ingress frame bound`);
    // Receive timestamps may coalesce in TCP; sliding windows are authoritative.
    const window = messages.filter(
      (entry) => entry.at > current.at - 1000 && entry.at <= current.at,
    );
    assert.ok(window.length <= 90, `${label}: 90 total per sliding second`);
    const ordinary = window.filter(
      (entry) => entry.message.method !== "ping" && !heartbeatIds.has(entry.message.id),
    );
    assert.ok(
      ordinary.length <= 80,
      `${label}: 80 ordinary per sliding second; count=${ordinary.length}, spanMs=${current.at - (ordinary[0]?.at ?? current.at)}, methods=${JSON.stringify(
        ordinary.reduce<Record<string, number>>((counts, entry) => {
          const method = typeof entry.message.method === "string" ? entry.message.method : "reply";
          counts[method] = (counts[method] ?? 0) + 1;
          return counts;
        }, {}),
      )}`,
    );
    if (index > 0 && label === "client send")
      assert.ok(current.at - messages[index - 1].at >= 10, "Minimum dispatch spacing");
  }
}
export function assertPartial(state: Record<string, unknown>): string {
  assert.ok(record(state.activeTurn) && state.activeTurn.id === "owned-turn");
  assert.ok(Array.isArray(state.activeTurn.responseParts));
  const part: unknown = state.activeTurn.responseParts[0];
  assert.ok(record(part) && part.id === "output" && typeof part.content === "string");
  assert.ok(part.content.startsWith("partial:") || part.content.startsWith("x"));
  return part.content;
}
export function assertPending(state: Record<string, unknown>, index = 0): void {
  assert.ok(Array.isArray(state.inputNeeded));
  const pending: unknown = state.inputNeeded.find(
    (value: unknown) => record(value) && value.id === `pending-${index}`,
  );
  assert.ok(record(pending) && pending.kind === "chatInput" && record(pending.request));
  assert.equal(pending.chat, `ahp-chat:/owned-${index}-work`);
  assert.equal(pending.request.id, `question-${index}`);
}

// Independent assertion of delivered deltas, not an application reducer. Snapshot
// boundaries reset the expected suffix; global sequence gaps remain permitted.
export function assertOrderedDeltas(messages: readonly Record<string, unknown>[]): void {
  let floor = -1;
  let next = 5;
  let observing = false;
  for (const message of messages) {
    if (record(message.result)) {
      const candidates: unknown[] = Array.isArray(message.result.snapshots)
        ? message.result.snapshots
        : [message.result.snapshot];
      for (const candidate of candidates) {
        if (!record(candidate) || candidate.resource !== "ahp-chat:/owned-0-work") continue;
        assert.ok(record(candidate.state) && typeof candidate.fromSeq === "number");
        floor = candidate.fromSeq;
        observing = record(candidate.state.activeTurn);
        if (!observing) continue;
        const text = assertPartial(candidate.state);
        const last = /(\d+),$/.exec(text)?.[1];
        next = last === undefined ? 5 : Number(last) + 5;
      }
    }
    if (
      message.method !== "action" ||
      !record(message.params) ||
      message.params.channel !== "ahp-chat:/owned-0-work"
    )
      continue;
    const { action, serverSeq } = message.params;
    assert.ok(record(action) && typeof serverSeq === "number");
    if (serverSeq <= floor) continue;
    floor = serverSeq;
    if (action.type === "chat/delta") {
      assert.ok(observing, "Delta has a preceding subscribed snapshot");
      assert.equal(action.content, `${next},`, "Every delivered delta is contiguous and ordered");
      next += 5;
    }
    if (action.type === "chat/turnComplete") {
      assert.equal(next, 600, "Terminal follows all deterministic deltas");
      observing = false;
    }
  }
}
