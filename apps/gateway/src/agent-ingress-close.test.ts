import { createServer } from "node:http";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { expect, test } from "vite-plus/test";
import { createAgentIngress } from "./agent-ingress.ts";
import { createAgentTunnels } from "./agent-tunnels.ts";
import { tunnelIdentity, tunnelStore } from "./tunnel-test-fixture.ts";

function maskedFrame(opcode: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(payload.length < 126 ? 6 : 8);
  header[0] = 0x80 | opcode;
  header[1] = 0x80 | (payload.length < 126 ? payload.length : 126);
  if (payload.length >= 126) header.writeUInt16BE(payload.length, 2);
  // A zero mask is valid and keeps this independent wire fixture readable.
  return Buffer.concat([header, payload]);
}
async function waitFor(check: () => boolean, timeout = 4000): Promise<void> {
  const deadline = performance.now() + timeout;
  while (!check()) {
    if (performance.now() >= deadline) throw new Error("Fixture observation deadline");
    await delay(5);
  }
}

test.each([4001, 4003])(
  "Gateway peer Close %i without FIN closes the TCP socket and generation within 2s",
  async (code) => {
    const identity = await tunnelIdentity();
    const registry = tunnelStore(identity);
    const tunnels = createAgentTunnels();
    const observed: string[] = [];
    const closeCodes: number[] = [];
    const ingress = createAgentIngress({
      authority: "agent.example.test",
      issuerCertificatePem: identity.issuer.issuerCertificatePem,
      store: registry.store,
      stopping: () => false,
      tunnels: {
        ...tunnels,
        accept(admission, socket) {
          if (!(socket instanceof WebSocket)) throw new Error("Expected real ws transport");
          socket.on("close", (received) => closeCodes.push(received));
          return tunnels.accept(admission, socket);
        },
      },
    });
    const server = createServer();
    const sockets = new Set<Socket>();
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.once("close", () => observed.push("transport-close"));
    });
    server.on("upgrade", (request, socket, head) =>
      ingress.upgrade(request, socket, head, new AbortController().signal),
    );
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture port");
    const peer = connect({ host: "127.0.0.1", port: address.port, allowHalfOpen: true });
    peer.on("error", () => {});
    let bytes = Buffer.alloc(0);
    peer.on("data", (part: Buffer) => {
      bytes = Buffer.concat([bytes, part]);
    });
    try {
      const headers = await identity.proof();
      peer.write(
        `GET /api/agent/tunnel HTTP/1.1\r\n${Object.entries(headers)
          .map(([name, value]) => `${name}: ${value}\r\n`)
          .join("")}\r\n`,
      );
      await waitFor(() => bytes.includes(Buffer.from("\r\n\r\n")));
      const headerEnd = bytes.indexOf("\r\n\r\n") + 4;
      expect(bytes.subarray(0, headerEnd).toString()).toContain("101 Switching Protocols");
      await waitFor(() => bytes.length >= headerEnd + 4);
      const lengthByte = bytes[headerEnd + 1];
      if (lengthByte === undefined) throw new Error("Missing frame length");
      const length = lengthByte === 126 ? bytes.readUInt16BE(headerEnd + 2) : lengthByte;
      const offset = headerEnd + (lengthByte === 126 ? 4 : 2);
      await waitFor(() => bytes.length >= offset + length);
      const initialize: unknown = JSON.parse(bytes.subarray(offset, offset + length).toString());
      if (
        typeof initialize !== "object" ||
        initialize === null ||
        !("id" in initialize) ||
        typeof initialize.id !== "number"
      )
        throw new Error("Missing initialization ID");
      peer.write(
        maskedFrame(
          1,
          Buffer.from(
            JSON.stringify({
              jsonrpc: "2.0",
              id: initialize.id,
              result: {
                protocolVersion: "0.3.0",
                serverSeq: 0,
                snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 0 }],
              },
            }),
          ),
        ),
      );
      await waitFor(() => tunnels.phase(identity.credential.agentId) === "ready");
      const payload = Buffer.alloc(2);
      payload.writeUInt16BE(code);
      const started = performance.now();
      peer.write(maskedFrame(8, payload));
      // Never call end(): the gateway must enforce its own deadline after receiving Close.
      await waitFor(() => observed.includes("transport-close"), 2400);
      expect(performance.now() - started).toBeLessThan(2400);
      expect(tunnels.phase(identity.credential.agentId)).toBeUndefined();
      expect(closeCodes).toEqual([code]);
    } finally {
      ingress.shutdown();
      peer.destroy();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
  8000,
);
