import { randomUUID } from "node:crypto";
import type { RawData } from "ws";

export type TunnelSocket = {
  readonly bufferedAmount: number;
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

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function sequence(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function model(value: unknown): boolean {
  return object(value) && ["id", "provider", "name"].every((key) => typeof value[key] === "string");
}
function agent(value: unknown): boolean {
  return (
    object(value) &&
    ["provider", "displayName", "description"].every((key) => typeof value[key] === "string") &&
    Array.isArray(value.models) &&
    value.models.every(model)
  );
}
// Required root contract from AHP 0.3.0, upstream commit
// 47e5e83367002182b13cbd5acb6587790edda77a. Optional metadata is not interpreted.
function initialized(value: unknown): boolean {
  if (
    !object(value) ||
    value.protocolVersion !== "0.3.0" ||
    !sequence(value.serverSeq) ||
    !Array.isArray(value.snapshots) ||
    value.snapshots.length !== 1
  )
    return false;
  const snapshot: unknown = value.snapshots[0];
  return (
    object(snapshot) &&
    snapshot.resource === "ahp-root://" &&
    sequence(snapshot.fromSeq) &&
    snapshot.fromSeq <= value.serverSeq &&
    object(snapshot.state) &&
    Array.isArray(snapshot.state.agents) &&
    snapshot.state.agents.every(agent)
  );
}
function rpcId(value: unknown): value is string | number {
  return typeof value === "string" || (typeof value === "number" && Number.isSafeInteger(value));
}

export function startAgentAhp(input: {
  socket: TunnelSocket;
  current: () => boolean;
  ready: () => void;
  fail: (reason: "protocol" | "timeout") => void;
}): { dispose(): void } {
  const { socket } = input;
  let disposed = false;
  let nextId = 1;
  let pending: { id: number; method: "initialize" | "ping" } | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let heartbeat: ReturnType<typeof setTimeout> | undefined;
  let windowStart = performance.now();
  let messages = 0;
  const live = (): boolean => !disposed && input.current();
  const fail = (reason: "protocol" | "timeout" = "protocol"): void => {
    if (live()) input.fail(reason);
  };
  const send = (value: unknown): void => {
    if (!live()) return;
    const text = JSON.stringify(value);
    if (socket.bufferedAmount + Buffer.byteLength(text) + 10 > 262144) {
      fail();
      return;
    }
    try {
      socket.send(text, (error) => {
        if (error) fail();
      });
    } catch {
      fail();
    }
  };
  const request = (method: "initialize" | "ping"): void => {
    if (!live()) return;
    const id = nextId++;
    pending = { id, method };
    if (method === "ping") heartbeat = setTimeout(() => request("ping"), 20000);
    timeout = setTimeout(() => fail("timeout"), method === "initialize" ? 5000 : 10000);
    send({
      jsonrpc: "2.0",
      id,
      method,
      params:
        method === "initialize"
          ? {
              channel: "ahp-root://",
              protocolVersions: ["0.3.0"],
              clientId: randomUUID(),
              initialSubscriptions: ["ahp-root://"],
            }
          : { channel: "ahp-root://" },
    });
  };
  const withinRate = (): boolean => {
    if (!live()) return false;
    const now = performance.now();
    if (now - windowStart >= 1000) {
      windowStart = now;
      messages = 0;
    }
    if (++messages <= 100) return true;
    fail();
    return false;
  };
  const controlPong = (): void => {
    withinRate();
  };
  const controlPing = (data: Buffer): void => {
    if (!withinRate()) return;
    if (socket.bufferedAmount + data.byteLength + 10 > 262144) {
      fail();
      return;
    }
    try {
      socket.pong(data, false, (error) => {
        if (error) fail();
      });
    } catch {
      fail();
    }
  };
  const message = (data: RawData, binary: boolean): void => {
    if (!withinRate()) return;
    if (binary) {
      fail();
      return;
    }
    const size = Array.isArray(data)
      ? data.reduce((sum, part) => sum + part.byteLength, 0)
      : data.byteLength;
    if (size > 65536) {
      fail();
      return;
    }
    const bytes = Array.isArray(data)
      ? Buffer.concat(data)
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data);
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      fail();
      return;
    }
    if (!object(value) || value.jsonrpc !== "2.0") {
      fail();
      return;
    }
    if ("method" in value) {
      if (
        typeof value.method !== "string" ||
        "result" in value ||
        "error" in value ||
        ("id" in value && !rpcId(value.id)) ||
        ("params" in value && !object(value.params) && !Array.isArray(value.params))
      ) {
        fail();
        return;
      }
      if ("id" in value) {
        if (value.method === "ping") {
          if (!object(value.params) || value.params.channel !== "ahp-root://")
            send({
              jsonrpc: "2.0",
              id: value.id,
              error: { code: -32602, message: "Invalid params" },
            });
          else send({ jsonrpc: "2.0", id: value.id, result: null });
        } else
          send({
            jsonrpc: "2.0",
            id: value.id,
            error: { code: -32601, message: "Method not found" },
          });
      }
      return;
    }
    if (!pending || value.id !== pending.id || !("result" in value) || "error" in value) {
      fail();
      return;
    }
    const method = pending.method;
    if (method === "initialize" ? !initialized(value.result) : value.result !== null) {
      fail();
      return;
    }
    clearTimeout(timeout);
    timeout = undefined;
    pending = undefined;
    if (!live()) return;
    if (method === "initialize") input.ready();
    if (method === "initialize") heartbeat = setTimeout(() => request("ping"), 20000);
  };
  socket.on("message", message);
  socket.on("ping", controlPing);
  socket.on("pong", controlPong);
  request("initialize");
  return {
    dispose(): void {
      disposed = true;
      clearTimeout(timeout);
      clearTimeout(heartbeat);
      pending = undefined;
      socket.off("message", message);
      socket.off("ping", controlPing);
      socket.off("pong", controlPong);
    },
  };
}
