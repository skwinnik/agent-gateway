import { channel } from "node:diagnostics_channel";
import type { RawData } from "ws";

export type TunnelSocket = {
  readonly bufferedAmount: number;
  readonly readyState?: number;
  send(data: string, callback: (error?: Error) => void): void;
  pong(data: Uint8Array, mask: boolean, callback: (error?: Error) => void): void;
  close(code: number): void;
  terminate(): void;
  on(event: "message", listener: (data: RawData, binary: boolean) => void): unknown;
  on(event: "ping" | "pong", listener: (data: Buffer) => void): unknown;
  on(event: "close" | "error", listener: () => void): unknown;
  off(event: "message", listener: (data: RawData, binary: boolean) => void): unknown;
  off(event: "ping" | "pong", listener: (data: Buffer) => void): unknown;
  off(event: "close" | "error", listener: () => void): unknown;
};

import { object, sequence, string } from "./agent-state.ts";
export type RpcResult = { ok: true; value: unknown } | { ok: false; code: number };
export type AgentRpc = {
  request(
    method: string,
    params: unknown,
    done: (result: RpcResult) => void,
    valid?: () => boolean,
  ): boolean;
  notify(method: string, params: unknown, valid?: () => boolean, sent?: () => void): void;
  available(): boolean;
  dispose(): void;
};
type Outbound = {
  text: string;
  bytes: number;
  heartbeat: boolean;
  valid: () => boolean;
  sent: () => void;
};
type Pending = {
  deadline: number;
  heartbeat: boolean;
  done: (result: RpcResult) => void;
  timer: ReturnType<typeof setTimeout>;
  valid: () => boolean;
  sent: boolean;
};
const queueDiagnostics = channel("agent-gateway.gateway.outbound");
export function startAgentAhp(input: {
  socket: TunnelSocket;
  current: () => boolean;
  fail: (reason: "protocol" | "timeout") => void;
  notification: (method: string, params: unknown) => void;
  capacity: () => void;
}): AgentRpc {
  const { socket } = input;
  let disposed = false;
  let nextId = 1;
  const pending = new Map<number, Pending>();
  const queue: Outbound[] = [];
  let queuedBytes = 0;
  // A socket write retains its count reservation until its callback runs.
  let writing = 0;
  let ordinaryWriting = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Keep 100ms of window headroom for transport/receiver scheduling jitter.
  // This is a rolling bound, not refill credit after an idle period.
  const windowMs = 1100;
  let lastSend = -Infinity;
  const sent: { at: number; heartbeat: boolean }[] = [];
  const received: number[] = [];
  const live = (): boolean => !disposed && input.current();
  const fail = (reason: "protocol" | "timeout" = "protocol"): void => {
    if (live()) input.fail(reason);
  };
  // Numeric scheduler accounting only; no allocation or socket read without a subscriber.
  const measure = (): void => {
    if (queueDiagnostics.hasSubscribers)
      queueDiagnostics.publish({
        pending: queue.length + writing,
        queuedBytes,
        bufferedBytes: socket.bufferedAmount,
      });
  };
  let draining = false;
  const drain = (): void => {
    if (draining) return;
    draining = true;
    try {
      clearTimeout(timer);
      timer = undefined;
      if (!live()) return;
      for (let i = queue.length - 1; i >= 0; i--) {
        const q = queue[i];
        if (q && !q.valid()) {
          queue.splice(i, 1);
          queuedBytes -= q.bytes;
        }
      }
      measure();
      if (!queue.length) return;
      const now = performance.now();
      while (sent[0] && sent[0].at <= now - windowMs) sent.shift();
      const heartbeatIndex = queue.findIndex((q) => q.heartbeat);
      const index = heartbeatIndex < 0 ? 0 : heartbeatIndex;
      const q = queue[index];
      if (!q) return;
      let delay = Math.max(0, lastSend + 10 - now);
      if (sent.length >= 90) delay = Math.max(delay, (sent[0]?.at ?? now) + windowMs - now);
      const ordinary = sent.filter((s) => !s.heartbeat);
      if (!q.heartbeat && ordinary.length >= 80)
        delay = Math.max(delay, (ordinary[0]?.at ?? now) + windowMs - now);
      if (delay > 0) {
        timer = setTimeout(drain, delay);
        return;
      }
      queue.splice(index, 1);
      queuedBytes -= q.bytes;
      if (queuedBytes + q.bytes + socket.bufferedAmount > 4194304) {
        fail();
        return;
      }
      let writeFailed = false;
      let completed = false;
      writing++;
      if (!q.heartbeat) ordinaryWriting++;
      const complete = (): boolean => {
        if (completed || disposed) return false;
        completed = true;
        writing--;
        if (!q.heartbeat) ordinaryWriting--;
        measure();
        return true;
      };
      try {
        socket.send(q.text, (error) => {
          if (!complete()) return;
          if (error) {
            writeFailed = true;
            fail();
          }
        });
        measure();
        // Socket work may consume time. Anchor the next send after that work,
        // before publishing causal completion or allowing reentrant enqueue.
        lastSend = performance.now();
        sent.push({ at: lastSend, heartbeat: q.heartbeat });
        if (!writeFailed && live()) q.sent();
      } catch {
        complete();
        fail();
      }
      if (queue.length && live()) timer = setTimeout(drain, 10);
    } finally {
      draining = false;
      if (queue.length && timer === undefined && live()) timer = setTimeout(drain, 10);
    }
  };
  const send = (
    value: unknown,
    heartbeat = false,
    valid: () => boolean = () => true,
    onSent: () => void = () => {},
  ): void => {
    if (!live()) return;
    const text = JSON.stringify(value);
    const bytes = Buffer.byteLength(text) + 10;
    const ordinary = queue.filter((q) => !q.heartbeat).length + ordinaryWriting;
    if (
      bytes > 1048586 ||
      queue.length + writing >= 256 ||
      (!heartbeat && ordinary >= 254) ||
      queuedBytes + bytes + socket.bufferedAmount > 4194304 - (heartbeat ? 0 : 4096)
    ) {
      fail();
      return;
    }
    queue.push({ text, bytes, heartbeat, valid, sent: onSent });
    queuedBytes += bytes;
    measure();
    drain();
  };
  const available = (): boolean =>
    live() && pending.size < 4 && [...pending.values()].filter((p) => !p.heartbeat).length < 3;
  const request: AgentRpc["request"] = (method, params, done, valid = () => true) => {
    const heartbeat = method === "ping";
    if (!live() || (heartbeat ? pending.size >= 4 : !available())) return false;
    const id = nextId++;
    const deadline =
      performance.now() + (["initialize", "reconnect"].includes(method) ? 5000 : 10000);
    const p: Pending = {
      deadline,
      heartbeat,
      done,
      valid,
      sent: false,
      timer: setTimeout(
        () => {
          if (!live()) return;
          pending.delete(id);
          fail("timeout");
        },
        ["initialize", "reconnect"].includes(method) ? 5000 : 10000,
      ),
    };
    pending.set(id, p);
    send(
      { jsonrpc: "2.0", id, method, params },
      heartbeat,
      () => {
        if (!pending.has(id)) return false;
        if (performance.now() >= deadline) {
          clearTimeout(p.timer);
          pending.delete(id);
          fail("timeout");
          return false;
        }
        if (!valid()) {
          clearTimeout(p.timer);
          pending.delete(id);
          done({ ok: false, code: -32800 });
          queueMicrotask(() => {
            if (live()) input.capacity();
          });
          return false;
        }
        return true;
      },
      () => {
        p.sent = true;
      },
    );
    return true;
  };
  const rate = (): boolean => {
    if (!live()) return false;
    const now = performance.now();
    while (received[0] !== undefined && received[0] <= now - 1000) received.shift();
    received.push(now);
    if (received.length <= 100) return true;
    fail();
    return false;
  };
  const controlPing = (data: Buffer): void => {
    if (!rate()) return;
    if (socket.bufferedAmount + queuedBytes + data.byteLength + 10 > 4194304) {
      fail();
      return;
    }
    try {
      socket.pong(data, false, (error) => {
        measure();
        if (error) fail();
      });
      measure();
    } catch {
      fail();
    }
  };
  const controlPong = (): void => {
    rate();
  };
  const message = (data: RawData, binary: boolean): void => {
    if (!rate()) return;
    const bytes = Array.isArray(data)
      ? Buffer.concat(data)
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data);
    if (binary || bytes.byteLength > 1048576) {
      fail();
      return;
    }
    let v: unknown;
    try {
      v = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      fail();
      return;
    }
    const nodes: { value: unknown; depth: number }[] = [{ value: v, depth: 0 }];
    let visited = 0;
    while (nodes.length) {
      const node = nodes.pop();
      if (!node) break;
      if (++visited > 65536 || node.depth > 64) {
        fail();
        return;
      }
      if (node.value !== null && typeof node.value === "object")
        for (const value of Object.values(node.value)) nodes.push({ value, depth: node.depth + 1 });
    }
    if (!object(v) || v.jsonrpc !== "2.0") {
      fail();
      return;
    }
    if ("method" in v) {
      if (
        !string(v.method) ||
        "result" in v ||
        "error" in v ||
        ("id" in v && !string(v.id) && !(typeof v.id === "number" && Number.isSafeInteger(v.id))) ||
        ("params" in v && !object(v.params) && !Array.isArray(v.params))
      ) {
        fail();
        return;
      }
      if ("id" in v) {
        const ping = v.method === "ping";
        const good = ping && object(v.params) && v.params.channel === "ahp-root://";
        send(
          good
            ? { jsonrpc: "2.0", id: v.id, result: null }
            : {
                jsonrpc: "2.0",
                id: v.id,
                error: {
                  code: ping ? -32602 : -32601,
                  message: ping ? "Invalid params" : "Method not found",
                },
              },
          ping,
        );
      } else input.notification(v.method, v.params);
      return;
    }
    if (!sequence(v.id) || "result" in v === "error" in v) {
      fail();
      return;
    }
    const p = pending.get(v.id);
    if (p && performance.now() >= p.deadline) {
      fail("timeout");
      return;
    }
    if (!p || !p.sent) {
      fail();
      return;
    }
    if (
      "error" in v &&
      (!object(v.error) || !Number.isSafeInteger(v.error.code) || !string(v.error.message))
    ) {
      fail();
      return;
    }
    clearTimeout(p.timer);
    pending.delete(v.id);
    if (p.valid())
      p.done(
        "result" in v
          ? { ok: true, value: v.result }
          : {
              ok: false,
              code: object(v.error) && typeof v.error.code === "number" ? v.error.code : -32603,
            },
      );
    else p.done({ ok: false, code: -32800 });
    if (live()) input.capacity();
  };
  socket.on("message", message);
  socket.on("ping", controlPing);
  socket.on("pong", controlPong);
  return {
    request,
    available,
    notify: (method, params, valid, sent) =>
      send({ jsonrpc: "2.0", method, params }, false, valid, sent),
    dispose() {
      measure();
      disposed = true;
      clearTimeout(timer);
      for (const p of pending.values()) clearTimeout(p.timer);
      pending.clear();
      queue.length = 0;
      queuedBytes = 0;
      writing = 0;
      ordinaryWriting = 0;
      measure();
      socket.off("message", message);
      socket.off("ping", controlPing);
      socket.off("pong", controlPong);
    },
  };
}
