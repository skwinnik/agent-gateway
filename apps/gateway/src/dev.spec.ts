import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { activeGateway, gatewayUrl, provision, worktree } from "@agent-gateway/development";
import { subprotocol } from "@agent-gateway/protocol";
import { expect, onTestFinished, test } from "vite-plus/test";
import { WebSocket } from "ws";
import { command } from "./admin";
import { api } from "./contract";
import { startDevelopment } from "./dev";

function fixture() {
  const root = mkdtempSync("/tmp/Sam's checkout-");
  const tree = worktree(root);
  onTestFinished(() => {
    for (const path of [root, dirname(tree.admin)]) rmSync(path, { recursive: true, force: true });
  });
  return tree;
}
async function busy() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
  });
  return (server.address() as AddressInfo).port;
}

test("development publishes real ports only while ready, rotates trust and remembers free ports", async () => {
  const tree = fixture();
  const port = await busy(),
    managementPort = await busy();
  await expect(activeGateway(tree)).rejects.toThrow();
  let previous: string | undefined;
  let previousURL: string | undefined;
  for (const first of [true, false]) {
    const app = await startDevelopment(
      first ? { root: tree.root, port, managementPort } : { root: tree.root },
    );
    try {
      const info = await activeGateway(tree);
      for (const name of ["owner.lock", "gateway.db"])
        expect(statSync(join(tree.gateway, name)).mode & 0o777).toBe(0o600);
      expect(info.port).not.toBe(port);
      expect(info.managementPort).not.toBe(managementPort);
      expect(gatewayUrl(info)).toBe(app.url);
      expect(app.dashboard).toBe("http://127.0.0.1:" + info.managementPort);
      for (const text of [app.dashboard, app.url, "pnpm dev:daemon", tree.root])
        expect(app.message).toContain(text);
      expect(app.message).not.toContain("--token");
      if (previousURL) expect(app.url).toBe(previousURL);
      previousURL = app.url;
      const pem = join(tree.gateway, `loopback-127.0.0.1-${info.port}.pem`);
      const cert = readFileSync(pem, "utf8");
      expect(cert).not.toBe(previous);
      previous = cert;
      expect(cert).not.toContain("PRIVATE KEY");
      expect(statSync(pem).mode & 0o777).toBe(0o600);
      const ws = new WebSocket(app.url, subprotocol, { ca: cert });
      try {
        await once(ws, "open");
        expect(ws.protocol).toBe(subprotocol);
      } finally {
        ws.terminate();
      }
      const page = await (await fetch(app.dashboard, { headers: { Accept: "text/html" } })).text();
      expect(page).toContain("/@vite/client");
      expect(page).toContain("/src/main.tsx");
      expect(
        await (await fetch(app.dashboard + "/docs", { headers: { Accept: "text/html" } })).text(),
      ).toContain("/src/reference.ts");
      expect((await fetch(app.dashboard + "/api/missing")).status).toBe(404);
      expect(
        (await fetch(app.dashboard, { headers: { Origin: "https://example.com" } })).status,
      ).toBe(403);
      const list = api.list.result.parse(await (await fetch(app.dashboard + api.list.path)).json());
      expect(list.daemons).toEqual([]);
      await expect(startDevelopment({ root: tree.root })).rejects.toThrow();
      expect(await activeGateway(tree)).toEqual(info);
    } finally {
      await app.close();
    }
    expect(existsSync(tree.admin)).toBe(false);
    expect(existsSync(join(tree.gateway, `loopback-127.0.0.1-${new URL(app.url).port}.pem`))).toBe(
      false,
    );
    await expect(activeGateway(tree)).rejects.toThrow();
  }
}, 15000);

test("worktree onboarding isolates manual IDs from one-time private provisioning", async () => {
  const tree = fixture();
  const app = await startDevelopment({ root: tree.root, port: 0, managementPort: 0 });
  try {
    const create = (mode: string) =>
      fetch(app.dashboard + api.create.path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Local", mode }),
      });
    const reference = await (await fetch(app.dashboard + "/api/v1/openapi.json")).json();
    const schema =
      reference.paths[api.create.path].post.requestBody.content["application/json"].schema;
    expect(schema.properties.mode.const).toBe("run");
    expect((await create("setup")).status).toBe(400);
    const response = await create("run");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const manual = api.create.result.parse(await response.json());
    expect(manual.command).toContain("Sam'\\''s checkout");
    expect(manual.command).toContain(`dev:daemon --url '${app.url}' --token '`);
    expect(manual.command).toContain(`--id '${manual.daemonId}'`);
    expect((await activeGateway(tree)).defaultId).toBeNull();
    const replace = await command(tree.gateway, ["reconnect", manual.daemonId, "run"], tree.admin);
    expect(replace).toContain(manual.daemonId);
    expect(replace).not.toContain(manual.command);
    await expect(
      command(tree.gateway, ["reconnect", manual.daemonId, "setup"], tree.admin),
    ).rejects.toThrow();
    const signal = new AbortController().signal;
    const stream = await fetch(app.dashboard + api.events.path, {
      signal: AbortSignal.timeout(4000),
    });
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader.read()).value).toContain(manual.daemonId);
    const local = await provision(tree, signal);
    const event = (await reader.read()).value!;
    expect(event).toContain(local.daemonId);
    expect(event).not.toContain(local.token);
    await reader.cancel();
    expect(local.token).toBeTruthy();
    expect(local.daemonId).not.toBe(manual.daemonId);
    expect(await provision(tree, signal)).toEqual({ daemonId: local.daemonId });
    expect((await activeGateway(tree)).defaultId).toBe(local.daemonId);
    const records = await (await fetch(app.dashboard + api.list.path)).json();
    expect(records.daemons).toHaveLength(2);
    expect(JSON.stringify(records)).not.toContain(local.token);
  } finally {
    await app.close();
  }
}, 15000);

test("two simultaneous launches isolate ownership and recover from a failed start", async () => {
  const first = fixture(),
    second = fixture();
  writeFileSync(first.admin, "occupied");
  await expect(startDevelopment({ root: first.root })).rejects.toThrow();
  expect(readFileSync(first.admin, "utf8")).toBe("occupied");
  rmSync(first.admin);
  const stale = createServer().listen(first.admin + ".stale");
  await once(stale, "listening");
  renameSync(first.admin + ".stale", first.admin);
  stale.close();
  const [a, b] = await Promise.all([
    startDevelopment({ root: first.root }),
    startDevelopment({ root: second.root }),
  ]);
  try {
    expect(a.url).not.toBe(b.url);
    expect(a.dashboard).not.toBe(b.dashboard);
    await a.close();
    expect((await activeGateway(second)).root).toBe(second.root);
  } finally {
    await b.close();
  }
}, 15000);
