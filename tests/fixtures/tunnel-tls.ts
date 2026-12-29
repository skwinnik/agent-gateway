/// <reference types="node" />
import { connect } from "node:net";
import type { Socket } from "node:net";
import { createServer } from "node:tls";
import type { Server } from "node:tls";

export type TunnelEdge = Server & { destroyConnections(): void; sni: string[] };
export function agentRequestEdge(
  key: Buffer,
  cert: Buffer,
  upstreamPort: () => number = () => 8080,
): TunnelEdge {
  const sockets = new Set<Socket>();
  const sni: string[] = [];
  const server = createServer({ key, cert }, (incoming) => {
    if (sni.length < 4096) sni.push(incoming.servername || "");
    const upstream = connect(upstreamPort(), "127.0.0.1");
    sockets.add(upstream);
    upstream.once("close", () => {
      sockets.delete(upstream);
      // Flush any received HTTP denial before ending a reset upstream.
      if (!upstream.readableEnded) incoming.end();
    });
    incoming.once("close", () => upstream.destroy());
    upstream.once("error", () => incoming.end());
    incoming.on("error", () => upstream.destroy());
    incoming.pipe(upstream);
    upstream.pipe(incoming);
  });
  // Include sockets that fail or stall before completing TLS.
  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  return Object.assign(server, {
    sni,
    destroyConnections(): void {
      for (const socket of sockets) socket.destroy();
    },
  });
}
export async function listenAgentEdge(server: TunnelEdge): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string") reject(new Error("Missing edge port"));
      else resolve(address.port);
    });
  });
}
export async function closeAgentEdge(server: TunnelEdge): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("TLS edge cleanup deadline")), 2500);
    server.close(() => {
      clearTimeout(timer);
      resolve();
    });
    server.destroyConnections();
  });
}
