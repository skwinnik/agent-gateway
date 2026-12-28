import { createServer, request as httpRequest } from "node:http";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { EventEmitter } from "node:events";
import { createAgentTunnels } from "./agent-tunnels.ts";
import type { AgentTunnels } from "./agent-tunnels.ts";
import { createAgentIngress } from "./agent-ingress.ts";
import { tunnelIdentity, tunnelStore, upgradeStatus } from "./tunnel-test-fixture.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
async function fixture(tunnels?: AgentTunnels, connectionSignal = new AbortController().signal) {
  const identity = await tunnelIdentity();
  const registry = tunnelStore(identity);
  let stopping = false;
  const ingress = createAgentIngress({
    authority: "agent.example.test",
    issuerCertificatePem: identity.issuer.issuerCertificatePem,
    store: registry.store,
    stopping: () => stopping,
    tunnels,
  });
  const server = createServer((request, response) => {
    void ingress.post(request, response, new AbortController().signal);
  });
  const sockets = new Set<import("node:stream").Duplex>();
  server.on("upgrade", (request, socket, head) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    ingress.upgrade(request, socket, head, connectionSignal);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  cleanups.push(async () => {
    stopping = true;
    ingress.shutdown();
    for (const socket of sockets) socket.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return {
    ...registry,
    identity,
    ingress,
    port: address.port,
    stop: () => {
      stopping = true;
    },
  };
}

test("real signed 101 commits once; replay and malformed handshakes cannot install", async () => {
  const f = await fixture();
  const proof = await f.identity.proof();
  expect(await upgradeStatus(f.port, proof)).toBe(101);
  expect(f.nonces.size).toBe(1);
  expect(await upgradeStatus(f.port, proof)).toBe(403);
  const bad = await f.identity.proof();
  expect(await upgradeStatus(f.port, { ...bad, "Sec-WebSocket-Key": "bad" })).toBe(403);
  expect(await upgradeStatus(f.port, bad)).toBe(403);
});

test("exact route and authority, invalid and expired proof fail closed", async () => {
  const f = await fixture();
  expect(
    await upgradeStatus(f.port, { ...(await f.identity.proof()), Host: "other.example.test" }),
  ).toBe(404);
  expect(await upgradeStatus(f.port, await f.identity.proof(), "/api/agent/tunnel?x")).toBe(404);
  expect(await upgradeStatus(f.port, await f.identity.proof(), "/other")).toBe(404);
  expect(await upgradeStatus(f.port, { ...(await f.identity.proof()), Signature: "invalid" })).toBe(
    403,
  );
  expect(
    await upgradeStatus(
      f.port,
      await f.identity.proof(
        undefined,
        Math.floor(Date.now() / 1000) - 120,
        Math.floor(Date.now() / 1000) - 60,
      ),
    ),
  ).toBe(403);
  expect(f.nonces.size).toBe(0);
});

test("disable during verification, failed nonce commit and final eligibility are checked", async () => {
  const f = await fixture();
  f.state.onRead = () => {
    queueMicrotask(() => {
      f.state.disabled = true;
    });
  };
  expect(await upgradeStatus(f.port, await f.identity.proof())).toBe(403);
  expect(f.nonces.size).toBe(0);
  f.state.onRead = undefined;
  f.state.disabled = false;
  f.state.failCommit = true;
  expect(await upgradeStatus(f.port, await f.identity.proof())).toBe(403);
  expect(f.nonces.size).toBe(0);
  f.state.failCommit = false;
  f.state.afterCommit = () => {
    if (f.nonces.size) f.state.disabled = true;
  };
  expect(await upgradeStatus(f.port, await f.identity.proof())).toBe(403);
  expect(f.nonces.size).toBe(1);
  f.state.afterCommit = undefined;
  f.state.disabled = false;
  expect(await upgradeStatus(f.port, await f.identity.proof())).toBe(101);
});

test("64 occupied verifications yield upgrade 503 without admission, then recover with fresh proof", async () => {
  const f = await fixture();
  const held = Array.from({ length: 64 }, () => {
    const request = httpRequest({
      hostname: "127.0.0.1",
      port: f.port,
      path: "/api/agent/events",
      method: "POST",
      headers: { Host: "agent.example.test", "Content-Length": "1000" },
    });
    request.on("error", () => {});
    request.on("response", (response) => response.resume());
    request.write("{");
    return request;
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(await upgradeStatus(f.port, await f.identity.proof())).toBe(503);
    expect(f.nonces.size).toBe(0);
  } finally {
    held.forEach((request) => request.destroy());
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await upgradeStatus(f.port, await f.identity.proof())).toBe(101);
});

class CapacityPeer extends EventEmitter {
  bufferedAmount = 0;
  pong(_data: Uint8Array, _mask: boolean, callback: (error?: Error) => void): void {
    callback();
  }
  send(_data: string, callback: (error?: Error) => void): void {
    callback();
  }
  close(): void {}
  terminate(): void {
    this.emit("close");
  }
}

test("tunnel capacity returns 503 after spending proof; freed capacity requires fresh proof", async () => {
  const tunnels = createAgentTunnels();
  const f = await fixture(tunnels);
  for (let i = 0; i < 256; i++)
    tunnels.accept(
      { agentId: String(i), fingerprint: "test", expiresAt: Date.now() + 60000 },
      new CapacityPeer(),
    );
  const proof = await f.identity.proof();
  expect(await upgradeStatus(f.port, proof)).toBe(503);
  expect(f.nonces.size).toBe(1);
  tunnels.disable("0");
  expect(await upgradeStatus(f.port, proof)).toBe(403);
  expect(await upgradeStatus(f.port, await f.identity.proof())).toBe(101);
});

test("proof expiry at commit cannot publish a tunnel", async () => {
  const f = await fixture();
  const now = Date.now();
  const proof = await f.identity.proof(
    undefined,
    Math.floor(now / 1000),
    Math.floor(now / 1000) + 1,
  );
  const clock = vi.spyOn(Date, "now");
  f.state.afterCommit = () => {
    if (f.nonces.size) clock.mockReturnValue(now + 2000);
  };
  try {
    expect(await upgradeStatus(f.port, proof)).toBe(403);
    expect(f.nonces.size).toBe(1);
  } finally {
    clock.mockRestore();
  }
});

test("cancelled admission and shutdown after commit cannot install or spend an unadmitted proof", async () => {
  const cancelled = await fixture(undefined, AbortSignal.abort());
  await expect(upgradeStatus(cancelled.port, await cancelled.identity.proof())).rejects.toThrow();
  expect(cancelled.nonces.size).toBe(0);
  const tunnels = createAgentTunnels();
  const controller = new AbortController();
  const f = await fixture(tunnels, controller.signal);
  f.state.afterCommit = () => {
    if (f.nonces.size) controller.abort();
  };
  await expect(upgradeStatus(f.port, await f.identity.proof())).rejects.toThrow();
  expect(f.nonces.size).toBe(1);
  expect(tunnels.phase(f.identity.credential.agentId)).toBeUndefined();
  const stopped = await fixture();
  stopped.state.afterCommit = () => {
    if (stopped.nonces.size) stopped.ingress.shutdown();
  };
  await expect(upgradeStatus(stopped.port, await stopped.identity.proof())).rejects.toThrow();
});
