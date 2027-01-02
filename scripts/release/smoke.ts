import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID, X509Certificate } from "node:crypto";
import { readFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { npmPackages } from "./artifacts.ts";

const [arch, sha] = process.argv.slice(2);
const engine = process.env.CONTAINER_ENGINE ?? "docker";
const platform = "linux/" + arch;
const network = "smoke-" + randomUUID();
const server = network + "-gateway";
const client = network + "-daemon";
const temp = mkdtempSync(join(tmpdir(), "smoke-"));
const tls = join(temp, "tls");
const url = "wss://gateway:8443/ws";
const image = (app: string) => `localhost/${app}:${sha}-${arch}`;

function previousStable() {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  assert.equal(git("rev-parse", "--is-shallow-repository"), "false", "Fetch full history and tags");
  const parent = git("rev-list", "--max-count=2", "HEAD").split("\n")[1];
  if (!parent) return;
  return git("tag", "--merged", parent, "--sort=-version:refname")
    .split("\n")
    .find((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
    ?.slice(1);
}

// Keep enrollment arguments and service logs out of subprocess error messages.
function run(...args: string[]) {
  const result = spawnSync(engine, args, { encoding: "utf8", timeout: 60000 });
  if (result.status !== 0) throw Error(`${engine} ${args[0]} failed during smoke test`);
  return result.stdout.trim();
}

async function until(description: string, ready: () => boolean) {
  for (let i = 0; i < 40; ++i) {
    if (ready()) return;
    await sleep(500);
  }
  throw Error("Timed out waiting for " + description);
}

function logs(name: string) {
  const result = spawnSync(engine, ["logs", name], { encoding: "utf8" });
  assert.equal(result.status, 0);
  const output = result.stdout + result.stderr;
  if (/st_[\w-]{43}|dk_[\w-]{43}|smoke-private|PRIVATE KEY/.test(output))
    throw Error("Credential in service logs");
  return output;
}

async function serve() {
  run(
    "run",
    "-d",
    "--platform",
    platform,
    "--network",
    network,
    "--network-alias",
    "gateway",
    "-p",
    "127.0.0.1::8443",
    "--name",
    server,
    "-v",
    server + ":/home/node/.agent-gateway-server",
    "-v",
    tls + ":/tls:ro",
    image("gateway"),
    "serve",
    "--host",
    "0.0.0.0",
    "--url",
    url,
    "--cert",
    "/tls/cert.pem",
    "--key",
    "/tls/key.pem",
  );
  await until("gateway readiness", () => logs(server).includes("Gateway ready."));
}

function admin(...args: string[]) {
  return run("exec", server, "gateway", ...args);
}

function stop(name: string) {
  run("stop", name);
  logs(name);
  assert.equal(run("inspect", "-f", "{{.State.ExitCode}}", name), "0");
  run("rm", name);
}

try {
  mkdirSync(tls);
  const cert = spawnSync(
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
      "/CN=gateway",
      "-addext",
      "subjectAltName=DNS:gateway",
      "-keyout",
      "key.pem",
      "-out",
      "cert.pem",
    ],
    { cwd: tls },
  );
  assert.equal(cert.status, 0);
  // Only the disposable TLS subdirectory is mounted. Its parent stays 0700.
  chmodSync(tls, 0o755);
  for (const file of ["key.pem", "cert.pem"]) chmodSync(join(tls, file), 0o644);
  run("network", "create", network);
  await serve();
  // A local container VM can lag the host that generated the test certificate.
  // Wait for its validity window without relaxing TLS verification.
  const certificate = new X509Certificate(readFileSync(join(tls, "cert.pem")));
  const wait =
    Date.parse(certificate.validFrom) - Number(run("exec", server, "date", "+%s")) * 1000;
  if (wait > 0) {
    assert(wait <= 60000, "Synchronize the container VM clock before running the smoke test");
    await sleep(wait + 1000);
  }
  const [record, command] = admin("create", "Test host", "run").split("\n");
  const { daemonId, state } = JSON.parse(record);
  assert.equal(state, "pending");
  const version = run("exec", server, "gateway", "--version");
  const token = command.match(/--token '(st_[\w-]{43})'$/)?.[1];
  assert(
    token && command.startsWith(`npx -y ${npmPackages.daemon}@${version} run --url '${url}' `),
  );
  const status = (state: string) => {
    const info = JSON.parse(admin("status", daemonId));
    assert.equal(info.daemonId, daemonId);
    return info.state === state;
  };
  let conversation: string | undefined;
  let scratch: string | undefined;
  function verifyPi() {
    for (const service of [server, client]) assert.notEqual(run("exec", service, "id", "-u"), "0");
    const directories = () =>
      run("exec", client, "ls", "-1", "/tmp")
        .split("\n")
        .filter((name) => name.startsWith("agent-gateway-"));
    assert.deepEqual(directories(), [], "Replacement must start without temporary workspaces");
    if (!conversation) run("exec", client, "mkdir", "-m", "000", "/tmp/denied");
    // Run the fixture separately from the service, with management still
    // bound to loopback. Nothing is installed in either image or volume.
    const result = spawnSync(
      engine,
      [
        "exec",
        "-i",
        server,
        "node",
        "--input-type=module-typescript",
        "-",
        "http://127.0.0.1:8080/api/v1",
        daemonId,
        "gateway",
        ...(conversation ? [conversation] : []),
      ],
      {
        input: readFileSync(join(import.meta.dirname, "pi-probe.ts")),
        encoding: "utf8",
        timeout: 120000,
      },
    );
    if (result.status !== 0)
      throw Error(
        "Packaged Pi inference failed on " +
          platform +
          " (" +
          (conversation ? "recovery" : "first chat") +
          ")",
      );
    const restored = directories();
    assert.equal(restored.length, 1);
    if (scratch) assert.equal(restored[0], scratch);
    scratch = restored[0];
    const timing = result.stderr.match(/Cold Pi check: \d+ ms/);
    assert(timing);
    console.log(platform + " " + timing[0]);
    if (!conversation) {
      assert(result.stderr.includes("Pi completed one MCP lookup"));
      console.log(platform + " completed one MCP lookup");
      conversation = result.stdout.trim();
      assert.match(conversation, /^[0-9a-f-]{36}$/);
    }
    const scan = spawnSync(
      engine,
      ["exec", client, "grep", "-arq", "smoke-private-", "/home/node/.agent-gateway"],
      { stdio: "ignore" },
    );
    assert.equal(scan.status, 1, "Provider credential in daemon volume or inspection failed");
  }
  async function connect(tag: string, ...args: string[]) {
    run(
      "run",
      "-d",
      "--platform",
      platform,
      "--network",
      network,
      "--name",
      client,
      "-v",
      client + ":/home/node/.agent-gateway",
      "-v",
      tls + "/cert.pem:/cert.pem:ro",
      "-e",
      "NODE_EXTRA_CA_CERTS=/cert.pem",
      tag,
      "run",
      ...args,
    );
    await until("registration", () => status("online"));
    assert(logs(client).includes(daemonId));
    if (tag === image("daemon")) verifyPi();
    stop(client);
    await until("disconnect", () => status("offline"));
  }
  await connect(
    image("daemon"),
    "--url",
    url,
    "--token",
    token,
    "--header",
    "X-Test: smoke-private",
  );
  stop(server);
  await serve();
  assert(status("offline"));
  await connect(image("daemon"));
  console.log("Both replacements retained the registered identity on " + platform);
  const previous = previousStable();
  if (previous) {
    const namespace = process.env.DOCKER_NAMESPACE;
    assert(namespace, "Set DOCKER_NAMESPACE to check the previous stable daemon");
    const tag = `${namespace}/daemon:${previous}`;
    assert.equal(run("run", "--rm", "--platform", platform, tag, "--version"), previous);
    await connect(tag);
    console.log(
      `Previous stable daemon ${previous} registered with saved credentials on ${version}`,
    );
  } else {
    console.log("Bootstrap only: skipping previous daemon check because no stable tag exists.");
  }
} finally {
  for (const name of [client, server]) {
    spawnSync(engine, ["rm", "-f", name]);
    spawnSync(engine, ["volume", "rm", name]);
  }
  spawnSync(engine, ["network", "rm", network]);
  rmSync(temp, { recursive: true, force: true });
}
