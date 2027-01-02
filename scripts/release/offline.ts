import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { npmPackages } from "./artifacts.ts";

async function port() {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const address = socket.address();
  assert(address && typeof address !== "string");
  await new Promise<void>((done) => socket.close(() => done()));
  return address.port;
}
async function stop(child?: ChildProcess) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
  try {
    const exited = once(child, "exit");
    child.kill();
    await exited;
  } finally {
    clearTimeout(timer);
  }
}
export async function offline(home: string) {
  const root = join(home, "node_modules");
  const runtime = join(root, npmPackages.daemon, "dist/runtimes/pi");
  for (const file of [
    "NOTICE",
    "LICENSE",
    "LICENSE.pi",
    "THIRD-PARTY",
    "package.json",
    "index.mjs",
  ])
    assert(statSync(join(runtime, file)).size > 0);
  assert.match(readFileSync(join(runtime, "NOTICE"), "utf8"), /OpenMA/);
  const daemon = join(root, npmPackages.daemon);
  const size = readdirSync(daemon, { recursive: true, encoding: "utf8" }).reduce((sum, name) => {
    const file = statSync(join(daemon, name));
    return sum + (file.isFile() ? file.size : 0);
  }, 0);
  assert(size > statSync(join(runtime, "index.mjs")).size);
  console.log("Installed daemon: " + size + " bytes");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-nodes",
      "-newkey",
      "rsa:2048",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      "key.pem",
      "-out",
      "cert.pem",
    ],
    { cwd: home, stdio: "ignore" },
  );
  const options = {
    cwd: home,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      TMPDIR: home,
      npm_config_offline: "true",
      npm_config_cache: join(home, "cache"),
      NODE_EXTRA_CA_CERTS: join(home, "cert.pem"),
    },
  };
  const args = (name: string) => [
    "--import",
    pathToFileURL(join(import.meta.dirname, "isolated-home.ts")).href,
    join(root, ".bin", name),
  ];
  const cli = args("agent-gateway-daemon");
  const run = (...command: string[]) =>
    execFileSync(process.execPath, [...cli, ...command], {
      ...options,
      encoding: "utf8",
      timeout: 30000,
    });
  const started = performance.now();
  assert.match(run("runtimes", "list"), /builtin:pi/);
  console.log("Cold runtime list: " + Math.round(performance.now() - started) + " ms");
  assert.match(run("runtimes", "check", "builtin:pi"), /ACP v1 compatible/);
  const tls = await port(),
    management = await port();
  const url = "wss://127.0.0.1:" + tls + "/ws",
    api = "http://127.0.0.1:" + management + "/api/v1";
  let logs = "";
  function start(command: string[]) {
    const child = spawn(process.execPath, command, options);
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => {
        logs += chunk;
      });
    return child;
  }
  const gateway = start([
    ...args("gateway"),
    "serve",
    "--url",
    url,
    "--key",
    "key.pem",
    "--cert",
    "cert.pem",
    "--port",
    String(tls),
    "--management-port",
    String(management),
  ]);
  let client: ChildProcess | undefined;
  try {
    for (let i = 0; i < 100 && !logs.includes("Gateway ready."); i++) await sleep(100);
    assert(logs.includes("Gateway ready."), "Offline gateway failed to start");
    const response = await fetch(api + "/daemons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Smoke", mode: "run" }),
    });
    const { daemonId, command } = await response.json();
    const token = command?.match(/--token '(st_[\w-]{43})'$/)?.[1];
    assert(token);
    client = start([...cli, "run", "--url", url, "--token", token]);
    for (let i = 0; i < 150; i++) {
      if ((await (await fetch(api + "/daemons/" + daemonId)).json()).state === "online") break;
      await sleep(100);
    }
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, "pi-probe.ts"), api, daemonId, "127.0.0.1"],
      { ...options, stdio: ["ignore", "ignore", "inherit"], timeout: 90000 },
    );
    console.log("Offline package pair streamed both Pi replies and completed one MCP lookup");
  } finally {
    await stop(client);
    await stop(gateway);
    assert(!/smoke-private|st_[\w-]{43}|dk_[\w-]{43}/.test(logs), "Unexpected credential in logs");
  }
}
