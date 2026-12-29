import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { expect, test } from "vite-plus/test";
import { createAgentIngress } from "./agent-ingress.ts";
import { createAgentTunnels } from "./agent-tunnels.ts";
import { tunnelIdentity, tunnelStore } from "./tunnel-test-fixture.ts";

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 4000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Wire deadline");
    await delay(5);
  }
}
test("actual authenticated ingress accepts >64 KiB state and rejects >1 MiB frames", async () => {
  const identity = await tunnelIdentity();
  const registry = tunnelStore(identity);
  const tunnels = createAgentTunnels();
  const ingress = createAgentIngress({
    authority: "agent.example.test",
    issuerCertificatePem: identity.issuer.issuerCertificatePem,
    store: registry.store,
    stopping: () => false,
    tunnels,
  });
  const server = createServer();
  server.on("upgrade", (req, socket, head) =>
    ingress.upgrade(req, socket, head, new AbortController().signal),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  const headers = await identity.proof();
  for (const name of ["Connection", "Upgrade", "Sec-WebSocket-Key", "Sec-WebSocket-Version"])
    delete headers[name];
  const peer = new WebSocket(`ws://127.0.0.1:${address.port}/api/agent/tunnel`, {
    headers,
    perMessageDeflate: false,
    handshakeTimeout: 4000,
  });
  peer.on("error", () => {});
  const closed = new Promise<number>((resolve) => peer.on("close", resolve));
  peer.on("message", (bytes) => {
    const value: unknown = JSON.parse(
      (Array.isArray(bytes)
        ? Buffer.concat(bytes)
        : Buffer.isBuffer(bytes)
          ? bytes
          : Buffer.from(bytes)
      ).toString(),
    );
    if (!value || typeof value !== "object" || !("method" in value) || !("id" in value)) return;
    if (value.method === "initialize")
      peer.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: value.id,
          result: {
            protocolVersion: "0.3.0",
            serverSeq: 0,
            snapshots: [
              {
                resource: "ahp-root://",
                fromSeq: 0,
                state: { agents: [], _meta: { large: "x".repeat(80000) } },
              },
            ],
          },
        }),
      );
    if (value.method === "listSessions")
      peer.send(JSON.stringify({ jsonrpc: "2.0", id: value.id, result: { items: [] } }));
  });
  try {
    await waitFor(() => tunnels.read(identity.credential.agentId)?.catalogueComplete === true);
    expect(tunnels.phase(identity.credential.agentId)).toBe("ready");
    peer.send("x".repeat(1048577));
    expect(await closed).toBe(1009);
    expect(tunnels.phase(identity.credential.agentId)).toBeUndefined();
  } finally {
    ingress.shutdown();
    peer.terminate();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 8000);
