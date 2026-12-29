/// <reference types="node" />
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { connect } from "node:tls";
import type { ConnectionOptions } from "node:tls";
import type { IncomingMessage, ClientRequest } from "node:http";

// Independent wire fixture: no application AHP or signing implementation imports.
// microsoft/agent-host-protocol@47e5e83367002182b13cbd5acb6587790edda77a:
// docs/specification/lifecycle.md, types/common/commands.ts, types/channels-root/state.ts.
export const ahpBaseline = "47e5e83367002182b13cbd5acb6587790edda77a";
export type WireObject = Record<string, unknown>;
export function object(value: unknown): WireObject {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value), "Wire object");
  return Object.fromEntries(Object.entries(value));
}
export function rootResult(agents: unknown[] = []): WireObject {
  return {
    protocolVersion: "0.3.0",
    serverSeq: 0,
    snapshots: [{ resource: "ahp-root://", state: { agents }, fromSeq: 0 }],
  };
}
export async function within<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export async function until(check: () => boolean, ms: number, label: string): Promise<void> {
  const deadline = performance.now() + ms;
  while (!check()) {
    if (performance.now() >= deadline) throw new Error(label);
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}
interface Socket extends EventEmitter {
  readyState: number;
  extensions: string;
  send(data: string | Buffer): void;
  ping(): void;
  close(code?: number): void;
  terminate(): void;
}
type SocketConstructor = new (
  url: string,
  options: {
    headers: Record<string, string>;
    ca?: Buffer;
    perMessageDeflate: boolean;
    handshakeTimeout: number;
    maxPayload: number;
    createConnection: (options: ConnectionOptions) => ReturnType<typeof connect>;
  },
) => Socket;
function isSocketConstructor(value: unknown): value is SocketConstructor {
  return (
    typeof value === "function" &&
    "prototype" in value &&
    value.prototype !== null &&
    typeof value.prototype === "object" &&
    "send" in value.prototype &&
    "terminate" in value.prototype
  );
}
const appRequire = createRequire(new URL("../../apps/gateway/package.json", import.meta.url));
const implementation: unknown = appRequire("ws");
assert.ok(isSocketConstructor(implementation), "Application ws dependency");
const WebSocket = implementation;
export type NativePeerOptions = {
  port: number;
  ca?: Buffer;
  headers: [string, string][];
  servername?: string;
  result?: WireObject;
  silentInitialize?: boolean;
  // Empty catalogue compatibility is explicit; scripted peers handle observation methods.
  observation?: (message: WireObject, peer: NativePeer) => void;
  pingMode?: "reply" | "silent" | "wrong-id" | "wrong-result";
};
export class NativePeer {
  readonly socket: Socket;
  readonly closed: Promise<number>;
  readonly opened: Promise<number>;
  readonly messages: WireObject[] = [];
  readonly started = performance.now();
  private receivedBytes = 0;
  initializedAt = 0;
  closeAt = 0;
  code: number | undefined;
  status = 0;
  failure: Error | undefined;
  constructor(options: NativePeerOptions) {
    const headers = Object.fromEntries(
      options.headers.filter(
        ([name]) =>
          !["connection", "upgrade", "sec-websocket-key", "sec-websocket-version"].includes(
            name.toLowerCase(),
          ),
      ),
    );
    this.socket = new WebSocket("wss://agent.example.test/api/agent/tunnel", {
      headers,
      ca: options.ca,
      perMessageDeflate: false,
      handshakeTimeout: 5000,
      maxPayload: 1048576,
      createConnection: (tlsOptions) =>
        connect({
          ...tlsOptions,
          host: "127.0.0.1",
          port: options.port,
          servername: options.servername ?? "agent.example.test",
          rejectUnauthorized: true,
        }),
    });
    this.closed = new Promise((resolve) =>
      this.socket.once("close", (code: number) => {
        this.code = code;
        this.closeAt = performance.now();
        resolve(code);
      }),
    );
    this.opened = new Promise((resolve) => {
      this.socket.once("open", () => {
        this.status = 101;
        resolve(101);
      });
      this.socket.once(
        "unexpected-response",
        (request: ClientRequest, response: IncomingMessage) => {
          this.status = response.statusCode ?? 0;
          response.resume();
          request.destroy();
          resolve(this.status);
        },
      );
      this.socket.once("error", () => resolve(0));
    });
    this.socket.on("error", () => {});
    this.socket.on("message", (data: unknown, binary: unknown) => {
      try {
        assert.equal(binary, false, "Gateway uses text JSON-RPC");
        assert.ok(Buffer.isBuffer(data) && data.length <= 1048576, "Bounded gateway frame");
        this.receivedBytes += data.length;
        assert.ok(this.receivedBytes <= 16 * 1024 * 1024, "Bounded fixture capture bytes");
        const message = object(JSON.parse(data.toString("utf8")));
        assert.equal(message.jsonrpc, "2.0");
        assert.ok(this.messages.length < 8192, "Bounded gateway traffic");
        this.messages.push(message);
        if (options.observation) {
          options.observation(message, this);
          if (message.method === "initialize" || message.method === "reconnect")
            this.initializedAt = performance.now();
          return;
        }
        if (message.method === "initialize") {
          assert.ok(
            typeof message.id === "number" || typeof message.id === "string",
            "Initialize ID",
          );
          const params = object(message.params);
          assert.equal(params.channel, "ahp-root://");
          assert.deepEqual(params.protocolVersions, ["0.3.0"]);
          assert.deepEqual(params.initialSubscriptions, ["ahp-root://"]);
          assert.ok(typeof params.clientId === "string" && params.clientId.length > 0);
          assert.equal(this.socket.extensions, "", "No compression");
          assert.equal(this.initializedAt, 0, "One initialize per connection");
          this.initializedAt = performance.now();
          if (!options.silentInitialize)
            this.send({ jsonrpc: "2.0", id: message.id, result: options.result ?? rootResult() });
        } else if (message.method === "ping") {
          assert.deepEqual(message.params, { channel: "ahp-root://" });
          assert.ok(typeof message.id === "number" || typeof message.id === "string", "Ping ID");
          if (options.pingMode !== "silent")
            this.send({
              jsonrpc: "2.0",
              id: options.pingMode === "wrong-id" ? "unrelated" : message.id,
              result: options.pingMode === "wrong-result" ? {} : null,
            });
        } else if (message.method === "listSessions") {
          assert.ok(
            typeof message.id === "number" || typeof message.id === "string",
            "Discovery ID",
          );
          assert.equal(object(message.params).channel, "ahp-root://");
          assert.equal(object(message.params).limit, 100);
          assert.equal(object(message.params).cursor, undefined);
          this.send({ jsonrpc: "2.0", id: message.id, result: { items: [] } });
        } else if (message.method === "reconnect") {
          const params = object(message.params);
          assert.equal(params.channel, "ahp-root://");
          assert.deepEqual(params.subscriptions, ["ahp-root://"]);
          assert.ok(typeof params.clientId === "string" && params.clientId.length > 0);
          assert.ok(
            typeof message.id === "number" || typeof message.id === "string",
            "Reconnect ID",
          );
          assert.ok(
            Number.isSafeInteger(params.lastSeenServerSeq) && Number(params.lastSeenServerSeq) >= 0,
          );
          this.initializedAt = performance.now();
          this.send({
            jsonrpc: "2.0",
            id: message.id,
            result: { type: "snapshot", snapshots: (options.result ?? rootResult()).snapshots },
          });
        } else {
          assert.equal(
            message.method,
            undefined,
            "No execution or unsolicited subscription traffic",
          );
        }
      } catch (error) {
        this.failure =
          error instanceof Error ? error : new Error("Gateway violated independent AHP contract");
      }
    });
  }
  send(value: unknown): void {
    this.socket.send(JSON.stringify(value));
  }
  async initialized(): Promise<WireObject> {
    assert.equal(
      await within(this.opened, 5500, "WSS upgrade deadline"),
      101,
      "Signed WSS upgrade",
    );
    await until(
      () => !!this.initializedAt || !!this.failure || this.code !== undefined,
      5500,
      "Initialize deadline",
    );
    this.check();
    const message = this.messages.find(
      (item) => item.method === "initialize" || item.method === "reconnect",
    );
    assert.ok(message, "Gateway sends initialize");
    return message;
  }
  check(): void {
    if (this.failure) throw this.failure;
  }
  async dispose(): Promise<void> {
    this.socket.terminate();
    await within(this.closed, 2500, "Native peer cleanup deadline");
  }
}
