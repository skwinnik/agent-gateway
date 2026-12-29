import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:https";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { EventEmitter } from "node:events";
import { tlsMaterial } from "./tunnel-credentials.ts";
import { NativePeer, object, until, within } from "./tunnel-native-peer.ts";
import type { WireObject, NativePeerOptions } from "./tunnel-native-peer.ts";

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
const require = createRequire(new URL("../../apps/gateway/package.json", import.meta.url));
const library: unknown = require("ws");
assert.ok(typeof library === "function");
const constructor: unknown = Reflect.get(library, "WebSocketServer");
assert.ok(serverConstructor(constructor));
const Server = constructor;

export type NativeControl = {
  peer: NativePeer;
  replies: WireObject[];
  send: (message: WireObject) => void;
  reply: (id: number | string) => Promise<WireObject>;
};
// Self-contained loopback control. It does not imitate Gateway reducers: tests
// explicitly drive requests and inspect the independent peer's exact replies.
export async function withNativeControl(
  options: Partial<NativePeerOptions>,
  run: (control: NativeControl) => Promise<void>,
): Promise<void> {
  const material = tlsMaterial();
  const server = createServer({ key: material.key, cert: material.ca });
  const sockets = new Set<Duplex>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  const wss = new Server({ noServer: true, perMessageDeflate: false });
  let remote: ControlSocket | undefined;
  let failure: Error | undefined;
  const replies: WireObject[] = [];
  server.on("upgrade", (request, socket, head) => {
    wss.handleUpgrade(request, socket, head, (accepted) => {
      remote = accepted;
      accepted.on("message", (data: unknown, binary: unknown) => {
        try {
          assert.equal(binary, false);
          assert.ok(Buffer.isBuffer(data));
          assert.ok(replies.length < 8192);
          replies.push(object(JSON.parse(data.toString("utf8"))));
        } catch (error) {
          failure = error instanceof Error ? error : new Error("Control response failed");
        }
      });
    });
  });
  let peer: NativePeer | undefined;
  try {
    await within(
      new Promise<void>((done) => server.listen(0, "127.0.0.1", done)),
      2000,
      "Control bind",
    );
    const address = server.address();
    assert.ok(address && typeof address !== "string" && address.port !== 8080);
    peer = new NativePeer({
      port: address.port,
      ca: material.ca,
      headers: [["host", "agent.example.test"]],
      ...options,
    });
    assert.equal(await within(peer.opened, 5500, "Control upgrade"), 101);
    await run({
      peer,
      replies,
      send(message) {
        assert.ok(remote);
        remote.send(JSON.stringify(message));
      },
      async reply(id) {
        await until(
          () => {
            peer?.check();
            if (failure) throw failure;
            return replies.some((reply) => reply.id === id);
          },
          5000,
          "Correlated control reply",
        );
        const found = replies.find((reply) => reply.id === id);
        assert.ok(found);
        return found;
      },
    });
    peer.check();
    if (failure) throw failure;
  } finally {
    if (peer) await peer.dispose();
    remote?.terminate();
    await within(new Promise<void>((done) => wss.close(done)), 2500, "Control WSS cleanup");
    const closed = new Promise<void>((done) => server.close(() => done()));
    for (const socket of sockets) socket.destroy();
    await within(closed, 2500, "Control TLS cleanup");
  }
}
export function initializeRequest(id: string | number = "initialize-control"): WireObject {
  return {
    jsonrpc: "2.0",
    id,
    method: "initialize",
    params: {
      channel: "ahp-root://",
      clientId: "independent-control",
      protocolVersions: ["0.3.0"],
      initialSubscriptions: ["ahp-root://"],
    },
  };
}
