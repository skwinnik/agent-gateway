import { createHash, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createServer } from "node:https";
import type { IncomingMessage } from "node:http";
import type { LookupFunction } from "node:net";
import { openStore } from "@agent-gateway/process-storage";
import { WebSocketServer } from "ws";
import type WebSocket from "ws";
import { certificateFixture } from "./synthetic-certificate.test-fixture.ts";
import { syntheticTlsFiles } from "./enrollment-command.test-helper.ts";

export const loopback: LookupFunction = (_hostname, options, callback) => {
  if (options.all) callback(null, [{ address: "127.0.0.1", family: 4 }]);
  else callback(null, "127.0.0.1", 4);
};
export const initFrame = JSON.stringify({
  jsonrpc: "2.0",
  id: "init-fixture",
  method: "initialize",
  params: {
    channel: "ahp-root://",
    protocolVersions: ["0.3.0"],
    clientId: "independent-fixture",
    initialSubscriptions: ["ahp-root://"],
  },
});
export async function savedTunnelIdentity(): Promise<{
  stateDir: string;
  certificatePem: string;
  cleanup(): void;
}> {
  const stateDir = mkdtempSync(join(tmpdir(), "host-tunnel-"));
  const fixture = await certificateFixture();
  const store = openStore({ role: "agent-host", stateDir, create: true });
  try {
    store.transaction((tx) =>
      tx.beginHostIdentity({
        origin: "https://enroll.example",
        privateKeyPem: fixture.privateKeyPem,
      }),
    );
    store.transaction((tx) =>
      tx.completeHostIdentity({
        origin: "https://enroll.example",
        ...fixture.response,
        issuerFingerprint: createHash("sha256")
          .update(new X509Certificate(fixture.response.issuerCertificatePem).raw)
          .digest("hex"),
      }),
    );
  } finally {
    store.close();
  }
  return {
    stateDir,
    certificatePem: fixture.response.certificatePem,
    cleanup: () => rmSync(stateDir, { recursive: true, force: true }),
  };
}
export async function tunnelPeer(
  connected?: (ws: WebSocket, req: IncomingMessage) => void,
): Promise<{
  port: number;
  ca: string;
  caFile: string;
  server: ReturnType<typeof createServer>;
  wss: WebSocketServer;
  close(): Promise<void>;
}> {
  const files = syntheticTlsFiles();
  const ca = readFileSync(files.cert, "utf8");
  const server = createServer({ cert: ca, key: readFileSync(files.key) });
  const sockets = new Set<import("node:stream").Duplex>();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  if (connected)
    server.on("upgrade", (req, socket, head) =>
      wss.handleUpgrade(req, socket, head, (ws) => connected(ws, req)),
    );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture address unavailable");
  return {
    port: address.port,
    ca,
    caFile: files.cert,
    server,
    wss,
    async close() {
      for (const ws of wss.clients) ws.terminate();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      rmSync(files.dir, { recursive: true, force: true });
    },
  };
}
