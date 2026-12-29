import { request as httpRequest } from "node:http";
import { WebSocket } from "ws";
import { expect, test } from "vite-plus/test";
import { createGatewayServer } from "./serving.ts";
import { tunnelIdentity, tunnelStore, upgradeStatus } from "./tunnel-test-fixture.ts";

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

test("real serving boundary initializes independent AHP peers, replaces, revokes and shuts down", async () => {
  const identity = await tunnelIdentity();
  const registry = tunnelStore(identity);
  let current = true;
  const server = createGatewayServer({
    revision: "a".repeat(40),
    resources: {
      "/": { contentType: "text/html", body: "" },
      "/assets/admin.css": { contentType: "text/css", body: "" },
      "/assets/admin.js": { contentType: "text/javascript", body: "" },
      "/assets/gate.svg": { contentType: "image/svg+xml", body: "" },
    },
    storageMode: "configured",
    isStopping: () => false,
    admin: {
      host: "admin.example.test",
      issuer: "https://team.cloudflareaccess.com",
      audience: "a".repeat(64),
      email: "admin@example.test",
    },
    coordinator: { verify: async () => ({ isCurrent: () => current }), shutdown: () => {} },
    registration: {
      origin: "https://agent.example.test",
      issuer: identity.issuer,
      store: registry.store,
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  const peers: WebSocket[] = [];
  const connect = async () => {
    const headers = await identity.proof();
    for (const key of ["Connection", "Upgrade", "Sec-WebSocket-Key", "Sec-WebSocket-Version"])
      delete headers[key];
    const peer = new WebSocket(`ws://127.0.0.1:${address.port}/api/agent/tunnel`, {
      headers,
      perMessageDeflate: false,
      handshakeTimeout: 5000,
    });
    peers.push(peer);
    const closed = new Promise<number>((resolve) => peer.once("close", resolve));
    const initialized = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Initialize deadline")), 5000);
      peer.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      peer.on("message", (bytes, binary) => {
        clearTimeout(timer);
        try {
          const request: unknown = JSON.parse(
            (Array.isArray(bytes)
              ? Buffer.concat(bytes)
              : Buffer.isBuffer(bytes)
                ? bytes
                : Buffer.from(bytes)
            ).toString(),
          );
          expect(binary).toBe(false);
          if (!object(request) || typeof request.id !== "number") throw new Error("Missing ID");
          if (request.method === "listSessions") {
            peer.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: { items: [] } }));
            return;
          }
          if (request.method === "reconnect") {
            peer.send(
              JSON.stringify({
                jsonrpc: "2.0",
                id: request.id,
                result: {
                  type: "snapshot",
                  snapshots: [{ resource: "ahp-root://", fromSeq: 4, state: { agents: [] } }],
                },
              }),
            );
            resolve();
            return;
          }
          if (request.method === "ping") {
            peer.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: null }));
            return;
          }
          expect(request).toMatchObject({
            jsonrpc: "2.0",
            method: "initialize",
            params: {
              channel: "ahp-root://",
              protocolVersions: ["0.3.0"],
              initialSubscriptions: ["ahp-root://"],
              clientId: expect.any(String),
            },
          });
          if (!object(request) || typeof request.id !== "number") throw new Error("Missing ID");
          // Wire peer does not call the gateway's AHP validators or constructors.
          peer.send(
            JSON.stringify({
              jsonrpc: "2.0",
              id: request.id,
              result: {
                protocolVersion: "0.3.0",
                serverSeq: 4,
                snapshots: [
                  {
                    resource: "ahp-root://",
                    state: {
                      agents: [
                        {
                          provider: "native",
                          displayName: "Native",
                          description: "Independent fixture",
                          models: [{ id: "sample", provider: "native", name: "Sample" }],
                        },
                      ],
                    },
                    fromSeq: 2,
                  },
                ],
                _meta: { future: true },
              },
            }),
          );
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
    await initialized;
    return { peer, closed };
  };
  const disable = async (disabled: boolean) =>
    new Promise<number>((resolve, reject) => {
      const body = JSON.stringify({ id: identity.credential.agentId, disabled });
      const request = httpRequest(
        {
          hostname: "127.0.0.1",
          port: address.port,
          path: "/api/admin/registry/agents/disable",
          method: "POST",
          headers: {
            Host: "admin.example.test",
            Origin: "https://admin.example.test",
            "Cf-Access-Jwt-Assertion": "synthetic",
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          },
        },
        (response) => {
          response.resume();
          response.once("end", () => resolve(response.statusCode ?? 0));
        },
      );
      request.setTimeout(5000, () => request.destroy(new Error("Admin deadline")));
      request.once("error", reject);
      request.end(body);
    });
  try {
    const first = await connect();
    // An unauthenticated attempt must leave the current generation intact.
    expect(
      await upgradeStatus(address.port, { ...(await identity.proof()), Signature: "invalid" }),
    ).toBe(403);
    expect(first.peer.readyState).toBe(WebSocket.OPEN);
    const second = await connect();
    expect(await first.closed).toBe(4001);
    registry.state.failCommit = true;
    expect(await disable(true)).toBe(503);
    expect(second.peer.readyState).toBe(WebSocket.OPEN);
    registry.state.failCommit = false;
    registry.state.afterCommit = () => {
      if (registry.state.disabled) current = false;
    };
    expect(await disable(true)).toBe(403);
    expect(await second.closed).toBe(4003);
    expect(await upgradeStatus(address.port, await identity.proof())).toBe(403);
    registry.state.afterCommit = undefined;
    current = true;
    expect(await disable(false)).toBe(200);
    const third = await connect();
    server.emit("agent-shutdown");
    await third.closed;
    await expect(upgradeStatus(address.port, await identity.proof())).rejects.toThrow();
  } finally {
    server.emit("agent-shutdown");
    for (const peer of peers) peer.terminate();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}, 15000);
