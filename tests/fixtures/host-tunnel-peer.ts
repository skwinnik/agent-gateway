// Independent AHP client: microsoft/agent-host-protocol commit
// 47e5e83367002182b13cbd5acb6587790edda77a, lifecycle.md,
// types/common/commands.ts and types/channels-root/state.ts. No application imports.
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { TLSSocket } from "node:tls";
import type { Socket } from "node:net";
import { createRequire } from "node:module";
import { createHash, verify, X509Certificate } from "node:crypto";
import type { WebSocketServer, WebSocket, RawData } from "ws";
import { record, until, within } from "./host-tunnel-process.ts";

type WsModule = { WebSocketServer: typeof WebSocketServer };
function wsModule(value: unknown): value is WsModule {
  return (
    (record(value) || typeof value === "function") &&
    "WebSocketServer" in value &&
    typeof value.WebSocketServer === "function" &&
    "prototype" in value.WebSocketServer &&
    record(value.WebSocketServer.prototype) &&
    typeof value.WebSocketServer.prototype.handleUpgrade === "function"
  );
}
const dependency: unknown = createRequire(
  new URL("../../apps/agent-host/package.json", import.meta.url),
)("ws");
assert.ok(wsModule(dependency), "Installed ws server API");
const Server = dependency.WebSocketServer;
export type PeerConnection = {
  socket: WebSocket;
  replies: Record<string, unknown>[];
  nonce: string;
  closed?: number;
  received: { at: number; bytes: number; message: Record<string, unknown> }[];
};
export type IndependentPeer = Awaited<ReturnType<typeof independentPeer>>;
export async function independentPeer(
  material: { key: Buffer; ca: Buffer },
  certificatePem: string,
  proxyValue: string,
  connected?: (connection: PeerConnection, index: number) => void,
): Promise<{
  port: number;
  connections: PeerConnection[];
  errors: string[];
  disconnect(): void;
  disable(): void;
  stop(): Promise<void>;
  start(): Promise<void>;
  close(): Promise<void>;
  initialized(index: number): Promise<PeerConnection>;
  mode: { response: number; initialize: boolean; controlsOnly: boolean };
}> {
  const cert = new X509Certificate(certificatePem);
  const fingerprint = createHash("sha256").update(cert.raw).digest("hex");
  const used = new Set<string>();
  const errors: string[] = [];
  const connections: PeerConnection[] = [];
  const sockets = new Set<Socket>();
  const mode = { response: 101, initialize: true, controlsOnly: false };
  const websocket = new Server({ noServer: true, perMessageDeflate: false, maxPayload: 1048576 });
  const server = createServer({ key: material.key, cert: material.ca }, (_request, response) => {
    response.writeHead(404).end();
  });
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (request, socket, head) => {
    try {
      assert.ok(
        request.socket instanceof TLSSocket && request.socket.servername === "agent.example.test",
        "SNI preserved",
      );
      assert.ok(
        request.method === "GET" && request.url === "/api/agent/tunnel",
        "Exact method/path",
      );
      assert.ok(request.headers.host === "agent.example.test", "Public authority preserved");
      assert.ok(
        request.headers["cf-access-client-secret"] === proxyValue,
        "Scoped proxy header preserved",
      );
      for (const name of [
        "host",
        "connection",
        "upgrade",
        "sec-websocket-key",
        "sec-websocket-version",
        "signature",
        "signature-input",
        "cf-access-client-secret",
      ]) {
        assert.ok(
          request.rawHeaders.filter(
            (field, index) => index % 2 === 0 && field.toLowerCase() === name,
          ).length === 1,
          "Single header owner",
        );
      }
      assert.ok(
        !Object.keys(request.headers).some(
          (name) => name.startsWith("x-forwarded-") || name === "forwarded",
        ),
        "No forwarded authority",
      );
      const input = request.headers["signature-input"];
      const signature = request.headers.signature;
      assert.ok(typeof input === "string" && typeof signature === "string", "Proof fields");
      assert.ok(input.startsWith('agent=("@method" "@authority" "@path");'), "Signed components");
      assert.ok(
        input.includes(`;keyid="${fingerprint}"`) && input.includes(';alg="ecdsa-p256-sha256"'),
        "Enrolled key and algorithm",
      );
      const nonce = /;nonce="([A-Za-z0-9_-]{43})"/.exec(input)?.[1];
      const created = Number(/;created=(\d+)/.exec(input)?.[1]);
      const expires = Number(/;expires=(\d+)/.exec(input)?.[1]);
      const now = Math.floor(Date.now() / 1000);
      assert.ok(
        nonce &&
          !used.has(nonce) &&
          created <= now + 30 &&
          created >= now - 300 &&
          expires > now &&
          expires - created <= 300,
        "Fresh bounded proof",
      );
      const encoded = /^agent=:([A-Za-z0-9+/=]+):$/.exec(signature)?.[1];
      assert.ok(encoded, "Signature encoding");
      const base = `"@method": GET\n"@authority": agent.example.test\n"@path": /api/agent/tunnel\n"@signature-params": ${input.slice(6)}`;
      assert.ok(
        verify(
          "sha256",
          Buffer.from(base),
          { key: cert.publicKey, dsaEncoding: "ieee-p1363" },
          Buffer.from(encoded, "base64"),
        ),
        "Independent signature verification",
      );
      used.add(nonce);
      if (mode.response === 0) return;
      if (mode.response !== 101) {
        socket.end(
          `HTTP/1.1 ${mode.response} Fixture\r\nConnection: close\r\nContent-Length: 0\r\nLocation: https://other.example.test/\r\n\r\n`,
        );
        return;
      }
      websocket.handleUpgrade(request, socket, head, (ws) => {
        const previous = connections.at(-1);
        previous?.socket.close(4001);
        const connection: PeerConnection = { socket: ws, replies: [], received: [], nonce };
        connections.push(connection);
        ws.on("error", () => {
          errors.push("WebSocket error");
        });
        ws.once("close", (code) => {
          connection.closed = code;
        });
        ws.on("message", (data: RawData, binary: boolean) => {
          try {
            assert.ok(!binary, "Text JSON-RPC");
            const bytes = Array.isArray(data)
              ? Buffer.concat(data)
              : data instanceof ArrayBuffer
                ? Buffer.from(data)
                : data;
            const value: unknown = JSON.parse(bytes.toString("utf8"));
            assert.ok(record(value) && value.jsonrpc === "2.0", "JSON-RPC response");
            assert.ok(
              !bytes.toString("utf8").includes(proxyValue),
              "Proxy value absent from frames",
            );
            assert.ok(connection.replies.length < 8192, "Bounded replies");
            connection.replies.push(value);
            connection.received.push({
              at: performance.now(),
              bytes: bytes.length,
              message: value,
            });
          } catch {
            errors.push("Invalid AHP response");
            ws.terminate();
          }
        });
        if (connected) {
          connected(connection, connections.length - 1);
          return;
        }
        ws.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: "before",
            method: "ping",
            params: { channel: "ahp-root://" },
          }),
        );
        if (mode.initialize)
          ws.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: "init",
              method: "initialize",
              params: {
                channel: "ahp-root://",
                protocolVersions: ["0.3.0"],
                clientId: `independent-${connections.length}`,
                initialSubscriptions: ["ahp-root://"],
              },
            }),
          );
      });
    } catch {
      errors.push("Invalid signed upgrade");
      socket.destroy();
    }
  });
  async function listen(port: number): Promise<number> {
    return await within(
      new Promise<number>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => {
          server.off("error", reject);
          const address = server.address();
          if (!address || typeof address === "string") reject(new Error("Missing peer port"));
          else resolve(address.port);
        });
      }),
      2000,
      "peer listen",
    );
  }
  const port = await listen(0);
  const heartbeat = setInterval(() => {
    if (connected) return;
    for (const connection of connections)
      if (connection.socket.readyState === 1) {
        if (mode.controlsOnly) connection.socket.ping();
        else
          connection.socket.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: "heartbeat",
              method: "ping",
              params: { channel: "ahp-root://" },
            }),
          );
      }
  }, 1000);
  async function stopServer(): Promise<void> {
    await within(
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
      2500,
      "peer listener close",
    );
  }
  return {
    port,
    connections,
    errors,
    mode,
    disconnect() {
      for (const connection of connections) connection.socket.terminate();
    },
    disable() {
      mode.response = 403;
      connections.at(-1)?.socket.close(4003);
    },
    stop: stopServer,
    async start() {
      await listen(port);
    },
    async close() {
      clearInterval(heartbeat);
      await stopServer();
      await within(
        new Promise<void>((resolve) => websocket.close(() => resolve())),
        2500,
        "WebSocket server close",
      );
    },
    async initialized(index) {
      await until(
        () => connections[index]?.replies.some((reply) => reply.id === "init") === true,
        "independent initialization",
      );
      const connection = connections[index];
      assert.ok(connection);
      assert.deepEqual(
        connection.replies.find((reply) => reply.id === "before"),
        { jsonrpc: "2.0", id: "before", result: null },
      );
      assert.deepEqual(
        connection.replies.find((reply) => reply.id === "init"),
        {
          jsonrpc: "2.0",
          id: "init",
          result: {
            protocolVersion: "0.3.0",
            serverSeq: 0,
            snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 0 }],
          },
        },
      );
      return connection;
    },
  };
}
