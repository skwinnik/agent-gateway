import { channel } from "node:diagnostics_channel";
import { encodedBytes, WIRE_BYTES } from "./observation-types.ts";
import type { ObjectValue } from "./observation-types.ts";
export type OutboundOptions = Readonly<{
  current(): boolean;
  buffered(): number;
  send(text: string, done: (error?: Error) => void): void;
  failed(reason: "protocol" | "network"): void;
}>;
export type Outbound = Readonly<{
  enqueue(
    message: ObjectValue,
    options?: Readonly<{
      heartbeat?: boolean;
      deadline?: number;
      valid?: () => boolean;
      invalid?: ObjectValue;
      sent?: () => void;
    }>,
  ): boolean;
  close(): void;
  size(): Readonly<{ messages: number; bytes: number }>;
}>;
type Entry = {
  text: string;
  bytes: number;
  heartbeat: boolean;
  deadline: number;
  valid?: () => boolean;
  invalid?: ObjectValue;
  sent?: () => void;
};
const MAX_BYTES = 4_194_304;
const queueDiagnostics = channel("agent-gateway.host.outbound");
export function createOutbound(options: OutboundOptions): Outbound {
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queuedBytes = 0;
  const queue: Entry[] = [];
  const inFlight = new Set<ReturnType<typeof setTimeout>>();
  // A 100ms rolling margin absorbs transport/receiver scheduling jitter;
  // idle time never earns burst credit.
  const windowMs = 1100;
  let pumping = false;
  let lastSent = -Infinity;
  const ordinary: number[] = [];
  const all: number[] = [];
  // Numeric scheduler accounting only; no allocation or socket read without a subscriber.
  const measure = (): void => {
    if (queueDiagnostics.hasSubscribers)
      queueDiagnostics.publish({
        pending: queue.length + inFlight.size,
        queuedBytes,
        bufferedBytes: options.buffered(),
      });
  };
  const close = (): void => {
    measure();
    closed = true;
    clearTimeout(timer);
    for (const deadline of inFlight) clearTimeout(deadline);
    inFlight.clear();
    queue.length = 0;
    queuedBytes = 0;
    measure();
  };
  const fail = (reason: "protocol" | "network" = "protocol"): void => {
    if (closed) return;
    close();
    options.failed(reason);
  };
  const pump = (): void => {
    if (pumping) return;
    pumping = true;
    try {
      clearTimeout(timer);
      timer = undefined;
      if (closed) return;
      if (!options.current()) {
        close();
        return;
      }
      for (let index = queue.length - 1; index >= 0; index--) {
        const entry = queue[index];
        if (entry.valid && !entry.valid()) {
          queuedBytes -= entry.bytes;
          if (entry.invalid) {
            entry.text = JSON.stringify(entry.invalid);
            entry.bytes = encodedBytes(entry.invalid);
            queuedBytes += entry.bytes;
            entry.valid = undefined;
          } else queue.splice(index, 1);
        }
      }
      measure();
      const now = performance.now();
      if (queue.some((entry) => now >= entry.deadline)) {
        fail();
        return;
      }
      while (ordinary.length && now - ordinary[0] >= windowMs) ordinary.shift();
      while (all.length && now - all[0] >= windowMs) all.shift();
      const heartbeat = queue.findIndex((entry) => entry.heartbeat);
      const index = heartbeat < 0 ? 0 : heartbeat;
      const entry = queue[index];
      if (!entry) return;
      let delay = Math.max(0, lastSent + 10 - now);
      if (all.length >= 90) delay = Math.max(delay, all[0] + windowMs - now);
      if (!entry.heartbeat && ordinary.length >= 80)
        delay = Math.max(delay, ordinary[0] + windowMs - now);
      if (options.buffered() + queuedBytes > MAX_BYTES) {
        fail();
        return;
      }
      // Only one socket write may await completion. Queued deadlines still
      // run while it is blocked, including a heartbeat's earlier deadline.
      if (inFlight.size) {
        timer = setTimeout(pump, Math.min(...queue.map((item) => item.deadline - now)));
        return;
      }
      if (delay > 0) {
        timer = setTimeout(pump, Math.min(delay, ...queue.map((item) => item.deadline - now)));
        return;
      }
      queue.splice(index, 1);
      queuedBytes -= entry.bytes;
      const deadline = setTimeout(fail, Math.max(0, entry.deadline - now));
      inFlight.add(deadline);
      let returned = false;
      let completed = false;
      let completionError: Error | undefined;
      const finish = (): void => {
        if (closed) return;
        if (!options.current()) {
          close();
          return;
        }
        if (completionError || performance.now() >= entry.deadline) {
          fail(completionError ? "network" : "protocol");
          return;
        }
        // Keep reentrant enqueues behind this completion, including callback
        // work. A synchronous completion is finalized only after send returns.
        const wasPumping = pumping;
        pumping = true;
        try {
          entry.sent?.();
          if (closed) return;
          lastSent = performance.now();
          all.push(lastSent);
          if (!entry.heartbeat) ordinary.push(lastSent);
        } catch {
          fail("network");
        } finally {
          clearTimeout(deadline);
          inFlight.delete(deadline);
          measure();
          pumping = wasPumping;
          if (!pumping && !closed) pump();
        }
      };
      try {
        options.send(entry.text, (error) => {
          if (completed || closed) return;
          completed = true;
          completionError = error;
          if (returned) finish();
        });
        measure();
        returned = true;
        if (completed) finish();
      } catch {
        fail("network");
        return;
      }
    } finally {
      pumping = false;
      if (!closed && queue.length && timer === undefined)
        timer = setTimeout(
          pump,
          Math.max(
            0,
            Math.min(
              inFlight.size ? Infinity : 10,
              ...queue.map((item) => item.deadline - performance.now()),
            ),
          ),
        );
    }
  };
  return {
    close,
    size: () => ({ messages: queue.length, bytes: queuedBytes }),
    enqueue(message, settings = {}) {
      if (closed || !options.current()) return false;
      const bytes = Math.max(
        encodedBytes(message),
        settings.invalid ? encodedBytes(settings.invalid) : 0,
      );
      const heartbeat = settings.heartbeat === true;
      if (
        bytes > WIRE_BYTES ||
        queue.length + inFlight.size >= (heartbeat ? 256 : 254) ||
        queuedBytes + options.buffered() + bytes > MAX_BYTES - (heartbeat ? 0 : 4096)
      ) {
        fail();
        return false;
      }
      queue.push({
        text: JSON.stringify(message),
        bytes,
        heartbeat,
        // Public deadlines are wall-clock instants; capture their remaining
        // duration once so subsequent clock corrections cannot alter it.
        deadline:
          performance.now() +
          (settings.deadline === undefined ? 10_000 : settings.deadline - Date.now()),
        valid: settings.valid,
        invalid: settings.invalid,
        sent: settings.sent,
      });
      queuedBytes += bytes;
      measure();
      pump();
      return !closed;
    },
  };
}
