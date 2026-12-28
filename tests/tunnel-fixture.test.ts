import { test, expect } from "vite-plus/test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:https";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { TLSSocket } from "node:tls";
import { EventEmitter } from "node:events";
import { tlsMaterial } from "./fixtures/tunnel-credentials.ts";
import { NativePeer, rootResult, within } from "./fixtures/tunnel-native-peer.ts";

interface ControlSocket extends EventEmitter {
  send(data: string): void;
  terminate(): void;
}
interface ControlServer {
  handleUpgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    accepted: (socket: ControlSocket) => void,
  ): void;
  close(callback: () => void): void;
}
type ServerConstructor = new (options: {
  noServer: true;
  perMessageDeflate: false;
}) => ControlServer;
function serverConstructor(value: unknown): value is ServerConstructor {
  return (
    typeof value === "function" &&
    "prototype" in value &&
    value.prototype !== null &&
    typeof value.prototype === "object" &&
    "handleUpgrade" in value.prototype
  );
}
const require = createRequire(new URL("../apps/gateway/package.json", import.meta.url));
// ws exports a constructor with static properties; inspect its server export separately.
const library: unknown = require("ws");
assert.ok(typeof library === "function");
const wsServer: unknown = Reflect.get(library, "WebSocketServer");
assert.ok(serverConstructor(wsServer));
const Server = wsServer;

test("native peer preserves verified TLS, public Host, SNI and independent AHP wire shapes", async () => {
  const material = tlsMaterial();
  const tls = createServer({ key: material.key, cert: material.ca });
  const sockets = new Set<Duplex>();
  tls.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  const wss = new Server({ noServer: true, perMessageDeflate: false });
  let remote: ControlSocket | undefined;
  let boundary = false;
  const replies: unknown[] = [];
  tls.on("upgrade", (request, socket, head) => {
    boundary =
      request.headers.host === "agent.example.test" &&
      request.url === "/api/agent/tunnel" &&
      socket instanceof TLSSocket &&
      socket.servername === "agent.example.test";
    wss.handleUpgrade(request, socket, head, (accepted) => {
      remote = accepted;
      accepted.on("message", (data: unknown) => {
        if (Buffer.isBuffer(data)) replies.push(JSON.parse(data.toString("utf8")));
      });
      accepted.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            channel: "ahp-root://",
            protocolVersions: ["0.3.0"],
            initialSubscriptions: ["ahp-root://"],
            clientId: "fixture-control",
          },
        }),
      );
    });
  });
  let peer: NativePeer | undefined;
  try {
    await new Promise<void>((resolve) => tls.listen(0, "127.0.0.1", resolve));
    const address = tls.address();
    assert.ok(address && typeof address !== "string");
    peer = new NativePeer({
      port: address.port,
      ca: material.ca,
      headers: [["host", "agent.example.test"]],
    });
    await peer.initialized();
    expect(boundary).toBe(true);
    assert.ok(remote);
    const ping = new Promise<void>((resolve) => remote?.once("message", () => resolve()));
    // Wait for the initialization reply before installing the ping reply listener.
    const deadline = performance.now() + 1000;
    while (replies.length === 0 && performance.now() < deadline)
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(replies[0]).toEqual({ jsonrpc: "2.0", id: 1, result: rootResult() });
    remote.send(
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping", params: { channel: "ahp-root://" } }),
    );
    await within(ping, 1000, "Native ping response");
    const end = performance.now() + 1000;
    while (replies.length < 2 && performance.now() < end)
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(replies[1]).toEqual({ jsonrpc: "2.0", id: 2, result: null });
    peer.check();
  } finally {
    if (peer) await peer.dispose();
    remote?.terminate();
    await within(
      new Promise<void>((resolve) => wss.close(resolve)),
      2500,
      "Fixture server cleanup",
    );
    const closed = new Promise<void>((resolve) => tls.close(() => resolve()));
    for (const socket of sockets) socket.destroy();
    await within(closed, 2500, "TLS control cleanup");
  }
}, 10000);
