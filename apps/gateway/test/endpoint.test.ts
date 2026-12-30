import { once } from "node:events";
import { WebSocket } from "ws";
import { expect, test } from "vite-plus/test";
import { subprotocol, codes, maxMessage } from "@agent-gateway/protocol";
import { gateway } from "./fixture";
import { attach } from "../src/endpoint";
import { Store } from "../src/store";
import { join } from "node:path";

type Gateway = Awaited<ReturnType<typeof gateway>>;
async function connect(g: Gateway, version = subprotocol, autoPong = true) {
  const ws = new WebSocket(g.url, version, { ca: g.tls.cert, autoPong });
  await once(ws, "open");
  return ws;
}
async function rpc(ws: WebSocket, method: string, params: unknown) {
  ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "daemon." + method, params }));
  const [data] = await once(ws, "message");
  return JSON.parse(data.toString());
}
const registration = { version: "0.1.0", os: "linux" };
test("only a versioned, authenticated registration goes online", async () => {
  const g = await gateway();
  await expect(connect(g, "agent-gateway.v2")).rejects.toThrow();
  const daemonId = g.store.create("Test");
  const token = g.store.issue(daemonId);
  const ws = await connect(g);
  expect((await rpc(ws, "register", registration)).error.code).toBe(codes.protocol);
  expect((await rpc(ws, "auth", { daemonId, key: token })).error.code).toBe(codes.protocol);
  expect(
    (await rpc(ws, "enroll", { expectedDaemonId: crypto.randomUUID(), token })).error.code,
  ).toBe(codes.identityMismatch);
  const { result } = await rpc(ws, "enroll", { token });
  expect(result.daemonId).toBe(daemonId);
  expect(g.store.record(daemonId).firstRegistration).toBeNull();
  const client = await connect(g);
  expect((await rpc(client, "auth", { ...result, daemonId: crypto.randomUUID() })).error.code).toBe(
    codes.rejectedKey,
  );
  expect((await rpc(client, "auth", result)).result).toEqual({ daemonId });
  expect(
    (await rpc(client, "register", { ...registration, daemonId: crypto.randomUUID() })).error.code,
  ).toBe(codes.protocol);
  expect(g.sessions.online(daemonId)).toBe(false);
  expect((await rpc(client, "register", registration)).result).toEqual({ daemonId });
  expect(g.sessions.online(daemonId)).toBe(true);
});

test("bounds login time, request rate and frame size", async () => {
  const g = await gateway({ timeout: 200, rate: 2 });
  const idle = await connect(g);
  await once(idle, "close");
  const flood = await connect(g);
  await rpc(flood, "register", registration);
  await rpc(flood, "register", registration);
  flood.send("{}");
  await once(flood, "close");
  const big = await connect(g);
  big.send("a".repeat(maxMessage + 1));
  await once(big, "close");
});

test("rotation closes even a partially authenticated peer, delayed close never clears a newer socket", async () => {
  const g = await gateway();
  const id = g.store.create("Test");
  const original = g.store.redeem(g.store.issue(id));
  const first = await connect(g);
  await rpc(first, "auth", original);
  await rpc(first, "register", registration);
  const closed = once(first, "close");
  const second = await connect(g);
  await rpc(second, "auth", original);
  await rpc(second, "register", registration);
  await closed;
  expect(g.sessions.online(id)).toBe(true);
  const pending = await connect(g);
  await rpc(pending, "auth", original);
  const replaced = Promise.all([once(second, "close"), once(pending, "close")]);
  const fresh = g.store.redeem(g.store.issue(id));
  await replaced;
  expect(g.sessions.online(id)).toBe(false);
  const current = await connect(g);
  expect((await rpc(current, "auth", original)).error.code).toBe(codes.rejectedKey);
  await rpc(current, "auth", fresh);
  await rpc(current, "register", registration);
  expect(g.sessions.online(id)).toBe(true);
  g.store.revoke(id);
  await once(current, "close");
  expect(g.sessions.online(id)).toBe(false);
});

test("missing pong and gateway shutdown both clear availability, first registration persists", async () => {
  const g = await gateway({ heartbeat: 50 });
  const id = g.store.create("Test");
  const credentials = g.store.redeem(g.store.issue(id));
  for (const respond of [false, true]) {
    const client = await connect(g, subprotocol, respond);
    await rpc(client, "auth", credentials);
    await rpc(client, "register", registration);
    expect(g.sessions.online(id)).toBe(true);
    if (respond) g.sessions.close();
    await once(client, "close");
    expect(g.sessions.online(id)).toBe(false);
    expect(g.store.record(id).firstRegistration).not.toBeNull();
  }
  const reopened = new Store(join(g.tls.dir, "db"));
  const restarted = attach(g.server, g.path, reopened);
  try {
    expect(restarted.online(id)).toBe(false);
    expect(reopened.record(id).firstRegistration).not.toBeNull();
    const client = await connect(g);
    await rpc(client, "auth", credentials);
    await rpc(client, "register", registration);
    expect(restarted.online(id)).toBe(true);
  } finally {
    restarted.close();
    reopened.close();
  }
});

test("simultaneous WSS exchanges commit exactly once", async () => {
  const g = await gateway();
  const token = g.store.issue(g.store.create("Race"));
  const peers = await Promise.all([connect(g), connect(g)]);
  const replies = await Promise.all(peers.map((ws) => rpc(ws, "enroll", { token })));
  expect(replies.filter((reply) => reply.result)).toHaveLength(1);
  expect(replies.find((reply) => reply.error).error.code).toBe(codes.invalidToken);
});
