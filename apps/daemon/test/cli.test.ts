import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createServer } from "node:https";
import { once } from "node:events";
import { home } from "./home";
import { inspect } from "../src/status";
import { readConfig, type Host } from "../src/local";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test, expect, beforeAll, afterAll, vi, onTestFinished } from "vite-plus/test";
import { gateway, proxy, certificate, listen } from "../../gateway/test/fixture";
import { stage } from "../src/stage";
import { version } from "../package.json";

const root = mkdtempSync(join(tmpdir(), "pack-"));
const installed = join(root, "installed");
const executable = join(installed, "node_modules/.bin/agent-gateway-daemon");
const entry = join(installed, "node_modules/@agent-gateway/daemon/dist/index.mjs");
beforeAll(() => {
  mkdirSync(installed);
  execFileSync("pnpm", ["--filter", "@agent-gateway/gateway", "run", "build"]);
  const archive = join(root, "daemon.tgz");
  execFileSync("pnpm", ["--filter", "@agent-gateway/daemon", "pack", "--out", archive]);
  writeFileSync(
    join(installed, "package.json"),
    JSON.stringify({ private: true, dependencies: { "@agent-gateway/daemon": "file:" + archive } }),
  );
  execFileSync("pnpm", [
    "--dir",
    installed,
    "install",
    "--offline",
    "--ignore-scripts",
    "--store-dir",
    join(root, "cache"),
  ]);
}, 30_000);
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("the npm executable and the isolated staged runtime work outside the package cache", async () => {
  expect(execFileSync(executable, ["--version"], { encoding: "utf8" }).trim()).toBe(version);
  const g = await gateway();
  const host = home();
  const staged = stage(host.dir, realpathSync(entry));
  rmSync(join(root, "cache"), { recursive: true, force: true });
  expect(
    execFileSync(process.execPath, [staged, "--version"], {
      cwd: g.tls.dir,
      encoding: "utf8",
      env: {},
    }).trim(),
  ).toBe(version);
  const credentials = g.store.redeem(g.store.issue(g.store.create("Test")));
  writeFileSync(host.config, JSON.stringify({ ...credentials, url: g.url, headers: [] }), {
    mode: 0o600,
  });
  const installation = crypto.randomUUID();
  const service = start(host, g.tls.pem, "service", installation);
  await vi.waitFor(async () =>
    expect(await inspect(host)).toMatchObject({ state: "online", installation, mode: "service" }),
  );
  expect(g.sessions.online(credentials.daemonId)).toBe(true);
  const conflict = start(host, g.tls.pem, "run");
  expect((await conflict.closed)[0]).toBe(1);
  expect(conflict.logs.err).toContain("already running");
  service.child.kill("SIGTERM");
  expect(await service.closed).toEqual([0, null]);
});

function start(host: Host, pem: string, ...args: string[]) {
  const child = spawn(
    process.execPath,
    [
      "--import",
      join(import.meta.dirname, "account.ts"),
      args[0] === "service" ? host.entry : entry,
      ...args,
    ],
    {
      cwd: host.home,
      env: { HOME: host.home, NODE_EXTRA_CA_CERTS: pem, PATH: "" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const closed = once(child, "close");
  onTestFinished(() => {
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
  });
  const logs = { out: "", err: "" };
  child.stdout.on("data", (chunk) => (logs.out += chunk));
  child.stderr.on("data", (chunk) => (logs.err += chunk));
  return { child, logs, closed };
}

test("unattended run fails fast without credentials, then enrolls and logs safely through pipes", async () => {
  const host = home();
  const g = await gateway();
  const p = await proxy(g);
  const missing = start(host, g.tls.pem, "run");
  expect((await missing.closed)[0]).toBe(1);
  expect(missing.logs.err).toContain("--url and --token");
  const daemonId = g.store.create("Test");
  const token = g.store.issue(daemonId);
  const first = start(
    host,
    g.tls.pem,
    "run",
    "--url",
    p.url,
    "--token",
    token,
    "--header",
    "X-Access: privateValue",
  );
  await vi.waitFor(() => expect(first.logs.out).toContain(daemonId + " online"));
  const duplicate = start(host, g.tls.pem, "run");
  expect((await duplicate.closed)[0]).toBe(1);
  expect(duplicate.logs.err).toContain("already running");
  expect(g.sessions.online(daemonId)).toBe(true);
  p.drop();
  await vi.waitFor(() => expect(first.logs.err).toContain("connection lost"));
  const config = readConfig(host)!;
  for (const secret of [token, config.key, "privateValue"])
    expect(first.logs.out + first.logs.err).not.toContain(secret);
  first.child.kill("SIGKILL");
  await first.closed;
  const second = start(host, g.tls.pem, "run");
  await vi.waitFor(() => expect(second.logs.out).toContain(daemonId + " online"));
  expect(readConfig(host)).toEqual(config);
  second.child.kill("SIGKILL");
  await second.closed;
});

test.each(["SIGINT", "SIGTERM"] as const)(
  "%s releases the process, socket and lock both online and in backoff",
  async (signal) => {
    const host = home();
    const g = await gateway();
    const p = await proxy(g);
    const daemonId = g.store.create("Test");
    const token = g.store.issue(daemonId);
    const enroll = vi.spyOn(g.store, "redeem");
    for (const phase of ["online", "disconnected", "restarted"]) {
      const args = phase === "online" ? ["--url", p.url, "--token", token] : [];
      const run = start(host, g.tls.pem, "run", ...args);
      await vi.waitFor(() => expect(run.logs.out).toContain(daemonId + " online"));
      if (phase === "disconnected") {
        p.drop();
        await vi.waitFor(() => expect(run.logs.err).toContain("disconnected"));
      }
      const count = p.headers.length;
      run.child.kill(signal);
      expect(await run.closed).toEqual([0, null]);
      await vi.waitFor(() => expect(g.sessions.online(daemonId)).toBe(false));
      expect(await inspect(host)).toBeUndefined();
      expect(p.headers).toHaveLength(count);
    }
    expect(enroll).toHaveBeenCalledTimes(1);
  },
);

test("built gateway and packed daemon agree on public path, availability and revocation", async () => {
  const host = home();
  const tls = certificate();
  const reserve = createServer();
  const port = await listen(reserve);
  reserve.close();
  await once(reserve, "close");
  const url = "wss://127.0.0.1:" + port + "/custom/daemon/ws";
  const args = ["--import", "./apps/daemon/test/account.ts", "apps/gateway/dist/index.mjs"];
  const env = { HOME: host.home };
  const serve = [
    ...args,
    "serve",
    "--cert",
    tls.pem,
    "--key",
    join(tls.dir, "key.pem"),
    "--url",
    url,
    "--port",
  ];
  const invalid = spawnSync(process.execPath, [...serve, "65536"], { env, timeout: 2000 });
  expect(invalid.status).toBe(1);
  const admin = (...command: string[]) =>
    execFileSync(process.execPath, [...args, ...command], { env, encoding: "utf8" }).trim();
  const server = spawn(process.execPath, [...serve, String(port)], { env });
  let output = "";
  server.stdout.on("data", (chunk) => (output += chunk));
  server.stderr.on("data", (chunk) => (output += chunk));
  try {
    await vi.waitFor(() => expect(output).toContain("Gateway ready"));
    const [info, cmd] = admin("create", "Builder", "run").split("\n");
    const { daemonId } = JSON.parse(info);
    expect(cmd).toContain("--url '" + url + "'");
    const token = cmd.split("'").at(-2)!;
    const client = start(
      host,
      tls.pem,
      "run",
      "--url",
      url,
      "--token",
      token,
      "--header",
      "Authorization: Bearer privateValue",
    );
    await vi.waitFor(() => expect(client.logs.out).toContain(daemonId + " online"));
    const status = admin("status", daemonId);
    expect(JSON.parse(status).state).toBe("online");
    expect(JSON.parse(admin("revoke", daemonId)).state).toBe("offline");
    await vi.waitFor(() => expect(client.logs.err).toContain("action-required"), { timeout: 3000 });
    client.child.kill("SIGTERM");
    await client.closed;
    for (const secret of [token, readConfig(host)!.key, "privateValue"])
      expect((status + output + client.logs.err + client.logs.out).includes(secret)).toBe(false);
  } finally {
    if (server.exitCode === null) {
      server.kill("SIGTERM");
      await once(server, "close");
    }
  }
}, 10000);
