import { Socket } from "node:net";
import type { Duplex } from "node:stream";
import { z } from "zod";
import { debugLimits, observation, type DebugRecord } from "@agent-gateway/protocol";

const generation = z.uuidv4().nullable();
export const diagnostics = z.strictObject({ processId: z.uuidv4(), generation });
const control = z.strictObject({ generation, token: z.uuidv4() });
const frame = z.strictObject({ generation: z.uuidv4(), record: observation });
type Setup = z.infer<typeof diagnostics>;
export type Channel = ReturnType<typeof childChannel>;

function lines(stream: Duplex, receive: (data: unknown) => void) {
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("error", () => stream.destroy());
  stream.on("data", (chunk: string) => {
    try {
      pending += chunk;
      while (true) {
        const end = pending.indexOf("\n");
        if (end < 0) break;
        if (end > debugLimits.event + 1024) throw Error();
        const data: unknown = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end + 1);
        receive(data);
      }
      if (pending.length > debugLimits.event + 1024) stream.destroy();
    } catch {
      stream.destroy();
    }
  });
  stream.on("end", () => stream.destroy());
}
function write(stream: Duplex, value: unknown) {
  try {
    if (stream.destroyed || !stream.writable || stream.writableLength > debugLimits.buffer)
      return false;
    stream.write(JSON.stringify(value) + "\n");
    return true;
  } catch {
    return false;
  }
}
export function childChannel(
  setup: Setup,
  stream: Duplex = new Socket({ fd: 4, readable: true, writable: true }),
) {
  let current = setup.generation;
  const listeners = new Set<() => void>();
  lines(stream, (raw) => {
    const update = control.parse(raw);
    if (current !== update.generation) for (const reset of listeners) reset();
    current = update.generation;
    if (!write(stream, update)) stream.destroy();
  });
  stream.once("close", () => {
    current = null;
    for (const reset of listeners) reset();
  });
  return {
    onChange(reset: () => void) {
      listeners.add(reset);
      return () => listeners.delete(reset);
    },
    get generation() {
      return current;
    },
    publish(record: Omit<DebugRecord, "processId" | "source">) {
      if (!current) return;
      const event = { ...record, source: "provider", processId: setup.processId };
      const parsed = observation.safeParse(event);
      const projected = parsed.success
        ? parsed.data
        : { ...event, phase: "gap", data: { omitted: true } };
      if (!write(stream, { generation: current, record: projected })) stream.destroy();
    },
  };
}
export function parentChannel(
  stream: Duplex,
  publish: (generation: string, record: DebugRecord) => void,
  lost: () => void,
) {
  const pending = new Map<string, () => void>();
  lines(stream, (raw) => {
    const ack = control.safeParse(raw);
    if (ack.success) {
      const { token } = ack.data;
      pending.get(token)?.();
      pending.delete(token);
      return;
    }
    const message = frame.parse(raw);
    if (message.record.source === "provider") publish(message.generation, message.record);
  });
  stream.once("close", () => {
    for (const ready of pending.values()) ready();
    pending.clear();
    lost();
  });
  return (generation: string | null, ready: () => void) => {
    const token = crypto.randomUUID();
    if (stream.destroyed) {
      ready();
      lost();
      return;
    }
    pending.set(token, ready);
    if (pending.size > 64 || !write(stream, { generation, token })) stream.destroy();
  };
}
