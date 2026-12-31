import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { WebSocket } from "ws";
import { subprotocol, enrollment } from "@agent-gateway/protocol";
import { command } from "./admin";
import { api } from "./contract";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { get, request } from "node:https";
import type { AddressInfo, Server } from "node:net";
import { join } from "node:path";
import { afterAll, expect, test, vi } from "vite-plus/test";
import { options, serve } from "./serve";

const dir = mkdtempSync("/tmp/gateway-");
const cert = join(dir, "cert.pem");
const key = join(dir, "key.pem");
execFileSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    key,
    "-out",
    cert,
    "-subj",
    "/CN=localhost",
    "-days",
    "1",
  ],
  { stdio: "ignore" },
);
afterAll(() => rmSync(dir, { recursive: true }));
const args = ["--url", "wss://example.org/ws", "--cert", cert, "--key", key];
const config = { ...options(args), port: 0, managementPort: 0 };
function port(server: Server) {
  return (server.address() as AddressInfo).port;
}

test("--dev requires the daemon build from the gateway checkout", () => {
  const flags = [...args, "--dev"];
  expect(() => options(flags, join(dir, "node_modules/gateway/dist"))).toThrow("checkout");
  expect(() => options(flags, join(dir, "missing/apps/gateway/dist"))).toThrow("pnpm build");
  expect(() => options(flags, join(dir, "line\nbreak/apps/gateway/dist"))).toThrow("single-line");
});

test("--dev issues local dashboard and reconnect commands even with a self-signed certificate", async () => {
  const apps = join(dir, "Sam's checkout/apps");
  const dist = join(apps, "gateway/dist");
  mkdirSync(join(apps, "daemon/dist"), { recursive: true });
  writeFileSync(join(apps, "daemon/dist/index.mjs"), "");
  expect(options(args, dist).localDaemon).toBeUndefined();
  const storage = join(dir, "dev");
  const probe = await serve(storage, config);
  const wssPort = port(probe.wss);
  probe.close();
  const url = `wss://localhost:${wssPort}/ws`;
  const gateway = await serve(storage, {
    ...options([...args, "--dev"], dist),
    port: wssPort,
    managementPort: 0,
    url,
  });
  try {
    await expect(command(storage, ["development.info"])).rejects.toThrow();
    expect(existsSync(join(storage, `loopback-localhost-${wssPort}.pem`))).toBe(true);
    const response = await fetch(`http://127.0.0.1:${port(gateway.http)}${api.create.path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Local Mac", mode: "run" }),
    });
    const result = api.create.result.parse(await response.json());
    const prefix = `node '${dir}/Sam'\\''s checkout/apps/daemon/dist/index.mjs'`;
    expect(result.command.startsWith(`${prefix} run --url '${url}' --token '`)).toBe(true);
    const replacement = await command(storage, ["reconnect", result.daemonId, "setup"]);
    expect(replacement.split("\n")[1].startsWith(`${prefix} setup --url '${url}' --token '`)).toBe(
      true,
    );
  } finally {
    gateway.close();
  }
});

test("direct local WSS shares only its public certificate and scopes trust to the daemon process", async () => {
  const storage = join(dir, "local");
  const probe = await serve(storage, config);
  const wssPort = port(probe.wss);
  probe.close();
  const url = `wss://localhost:${wssPort}/ws`;
  const name = `loopback-localhost-${wssPort}.pem`;
  const path = join(storage, name);
  const gateway = await serve(storage, {
    ...config,
    port: wssPort,
    url,
    tls: { ...config.tls, cert: Buffer.concat([config.tls.cert, config.tls.key]) },
  });
  try {
    expect(readFileSync(path, "utf8").trim()).toBe(config.tls.cert.toString().trim());
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const response = await fetch(`http://127.0.0.1:${port(gateway.http)}/api/v1/daemons`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Mac", mode: "run" }),
    });
    const result = api.create.result.parse(await response.json());
    const prefix = `-- /usr/bin/env NODE_EXTRA_CA_CERTS="$HOME/.agent-gateway-server/${name}" agent-gateway-daemon`;
    expect(result.command).toContain(`${prefix} run --url '${url}'`);
    const replacement = await command(storage, ["reconnect", result.daemonId, "setup"]);
    expect(replacement.split("\n")).toHaveLength(2);
    expect(replacement).toContain(`${prefix} setup --url '${url}'`);
    expect(replacement).not.toContain("PRIVATE KEY");
  } finally {
    gateway.close();
  }
  expect(existsSync(path)).toBe(false);
  const remote = await serve(storage, { ...config, port: wssPort, host: "0.0.0.0", url });
  try {
    expect(existsSync(path)).toBe(false);
    expect(await command(storage, ["create", "Mac", "run"])).not.toContain("NODE_EXTRA_CA_CERTS");
  } finally {
    remote.close();
  }
});

test("public WSS keeps management private and separate", async () => {
  expect(options(args)).toMatchObject({ managementHost: "127.0.0.1", managementPort: 8080 });
  expect(() => options([...args, "--management-port", "0"])).toThrow("--management-port");
  const gateway = await serve(dir, { ...config, host: "0.0.0.0" });
  try {
    expect(gateway.http.address()).toMatchObject({ address: "127.0.0.1" });
    const list = await fetch(`http://127.0.0.1:${port(gateway.http)}/api/v1/daemons`);
    expect(await list.json()).toEqual({ daemons: [] });
    const { daemonId } = JSON.parse(
      (await command(dir, ["create", "Build", "run"])).split("\n")[0],
    );
    const deletion = await new Promise((resolve, reject) => {
      request(
        {
          host: "127.0.0.1",
          port: port(gateway.wss),
          path: api.list.path + "/" + daemonId,
          method: "DELETE",
          rejectUnauthorized: false,
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      )
        .on("error", reject)
        .end();
    });
    expect(deletion).toBe(404);
    expect(JSON.parse(await command(dir, ["status", daemonId])).state).toBe("pending");
    for (const path of [
      "/",
      "/docs",
      "/api/v1/daemons",
      "/api/v1/agents",
      "/api/v1/conversations",
      "/api/v1/openapi.json",
      "/api/v1/events",
    ]) {
      const status = await new Promise((resolve, reject) => {
        get(
          { host: "127.0.0.1", port: port(gateway.wss), path, rejectUnauthorized: false },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        ).on("error", reject);
      });
      expect(status).toBe(404);
    }
  } finally {
    gateway.close();
  }
});

test("failure to open storage releases the owner lock for a retry", async () => {
  const storage = join(dir, "retry");
  const path = join(storage, "gateway.db");
  mkdirSync(storage, { mode: 0o700 });
  mkdirSync(path);
  await expect(serve(storage, config)).rejects.toThrow();
  rmSync(path, { recursive: true });
  const restarted = await serve(storage, config);
  restarted.close();
});

test("explicit management bind warns and a conflict releases both the lock and WSS port", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const flags = options([...args, "--management-host", "0.0.0.0", "--management-port", "8181"]);
  expect(flags.managementPort).toBe(8181);
  const gateway = await serve(dir, { ...flags, port: 0, managementPort: 0 });
  const wssPort = port(gateway.wss);
  try {
    expect(gateway.http.address()).toMatchObject({ address: "0.0.0.0" });
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/without a login.*permanently delete daemons/),
    );
  } finally {
    gateway.close();
    warn.mockRestore();
  }
  await expect(serve(dir, { ...config, port: wssPort, managementPort: wssPort })).rejects.toThrow(
    "--management-port",
  );
  const restarted = await serve(dir, { ...config, port: wssPort });
  restarted.close();
});

test("SSE follows both adapters and live WSS sessions through replacement, reconnect and restart", async ({
  onTestFinished,
}) => {
  const storage = join(dir, "events");
  let gateway = await serve(storage, config);
  onTestFinished(() => gateway.close());
  function base() {
    return "http://127.0.0.1:" + port(gateway.http);
  }
  async function stream() {
    const response = await fetch(base() + api.events.path);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let pending = "";
    return {
      async next() {
        while (!pending.includes("\n\n")) {
          const { done, value } = await reader.read();
          if (done) throw Error("Stream ended");
          pending += value;
        }
        const frame = pending.slice(0, pending.indexOf("\n\n"));
        pending = pending.slice(frame.length + 2);
        expect(frame).toMatch(/^event: daemons\ndata: /);
        const snapshot = api.events.result.parse(JSON.parse(frame.split("data: ")[1]));
        expect(snapshot).toEqual(await (await fetch(base() + api.list.path)).json());
        return snapshot.daemons;
      },
      close: () => reader.cancel(),
    };
  }
  async function connect(protocols: string | string[] = subprotocol) {
    const socket = new WebSocket(`wss://127.0.0.1:${port(gateway.wss)}/ws`, protocols, {
      rejectUnauthorized: false,
    });
    await once(socket, "open");
    expect(socket.protocol).toBe(subprotocol);
    return socket;
  }
  async function rpc(ws: WebSocket, method: string, params: unknown) {
    ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
    const [data] = await once(ws, "message");
    return JSON.parse(data.toString()).result;
  }
  const first = await stream();
  expect(await first.next()).toEqual([]);
  const output = await command(storage, ["create", "Mac", "run"]);
  const [record] = await first.next();
  expect(record.state).toBe("pending");
  const second = await stream();
  expect(await second.next()).toEqual([record]);
  const created = await fetch(base() + api.create.path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Mac", mode: "setup" }),
  });
  expect(created.status).toBe(201);
  expect(await first.next()).toHaveLength(2);
  expect(await second.next()).toHaveLength(2);
  const credentials = enrollment.parse(
    await rpc(await connect(), "daemon.enroll", { token: output.split("'")[3] }),
  );
  async function register(version: string) {
    const ws = await connect(["agent-gateway.v1.agents", subprotocol]);
    await rpc(ws, "daemon.auth", credentials);
    await rpc(ws, "daemon.register", { os: "linux", version });
    return ws;
  }
  const original = await register("1");
  expect((await first.next())[0].state).toBe("online");
  expect((await second.next())[0].version).toBe("1");
  await first.close();
  expect(original.readyState).toBe(WebSocket.OPEN);
  const unavailable = await fetch(base() + api.list.path + "/" + record.daemonId + "/runtimes");
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toMatchObject({ error: { code: "unsupported_daemon" } });
  const replaced = once(original, "close");
  const current = await register("2");
  await replaced;
  expect((await second.next())[0].version).toBe("2");
  current.close();
  expect((await second.next())[0]).toMatchObject({ state: "offline", version: null, os: null });
  await register("3");
  expect((await second.next())[0].version).toBe("3");
  const restored = await stream();
  expect((await restored.next())[0].version).toBe("3");
  await command(storage, ["revoke", record.daemonId]);
  expect((await restored.next())[0].state).toBe("offline");
  expect((await second.next())[0].state).toBe("offline");
  gateway.close();
  gateway = await serve(storage, config);
  const restarted = await stream();
  expect((await restarted.next())[0]).toEqual({ ...record, state: "offline" });
  const deleted = await fetch(base() + api.list.path + "/" + record.daemonId, { method: "DELETE" });
  expect(deleted.status).toBe(204);
  const remaining = await restarted.next();
  expect(remaining).toHaveLength(1);
  expect(remaining[0].daemonId).not.toBe(record.daemonId);
  await restarted.close();
});
