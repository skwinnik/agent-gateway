import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  realpathSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";

let acceptedEntry;
export function requireAcceptedEntry(entry) {
  assert.ok(typeof entry === "string" && isAbsolute(entry), "Accepted entry is required");
  assert.ok(realpathSync(entry) === entry, "Accepted entry must be the actual file");
  acceptedEntry = entry;
}

export function gatewayFixture(entry, revision) {
  if (entry === undefined) return fixture("gateway", revision);
  assert.ok(isAbsolute(entry), "Accepted entry must be absolute");
  return { dir: mkdtempSync(join(tmpdir(), "accepted-gateway-test-")), entry };
}

export function fixture(app, revision = "a".repeat(40)) {
  assert.ok(!acceptedEntry, "Source fixtures are forbidden during package acceptance");
  const dir = mkdtempSync(join(tmpdir(), "app-test-"));
  try {
    const bundled = process.env.STORAGE_BUNDLES === "1";

    if (!bundled) {
      for (const name of [
        "gateway-probes",
        "process-storage",
        ...(app === "gateway" ? ["admin-ui"] : []),
      ]) {
        const shared = join(dir, "node_modules/@agent-gateway", name);
        mkdirSync(shared, { recursive: true });
        cpSync(`packages/${name}/src`, join(shared, "src"), { recursive: true });
        cpSync(`packages/${name}/package.json`, join(shared, "package.json"));
      }
    }
    if (!bundled && app === "gateway") {
      cpSync(realpathSync("apps/gateway/node_modules/jose"), join(dir, "node_modules/jose"), {
        recursive: true,
        dereference: true,
      });
    }
    if (!bundled) cpSync(`apps/${app}/src`, dir, { recursive: true });
    const entry = join(dir, "index.mjs");
    writeFileSync(
      entry,
      "process.send?.({ ready: true });\n" +
        readFileSync(`apps/${app}/${bundled ? "dist" : "src"}/index.mjs`, "utf8").replaceAll(
          "__GATEWAY_REVISION__",
          JSON.stringify(revision),
        ),
    );
    return { dir, entry };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

export function launch(entry, args = [], overrides = {}) {
  if (acceptedEntry) assert.ok(entry === acceptedEntry, "Launch must use the accepted entry");
  const started = performance.now();
  const child = spawn(process.execPath, [entry, ...args], {
    cwd: tmpdir(),
    env: { PATH: "/usr/bin:/bin", ...overrides },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  if (acceptedEntry && child.spawnargs[1] !== acceptedEntry) {
    child.kill("SIGKILL");
    throw new Error("Launch did not use the accepted entry");
  }
  let readyAt;
  child.on("message", (message) => {
    if (message.ready === true) readyAt = performance.now();
  });
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (data) => {
    stdout += data;
  });
  child.stderr.on("data", (data) => {
    stderr += data;
  });
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => child.kill("SIGKILL"), 7500);
    child.once("error", reject);
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      resolve({
        code,
        signal,
        stdout,
        stderr,
        elapsed: performance.now() - started,
        startup: readyAt - started,
        execution: performance.now() - readyAt,
      });
    });
  });
  return { child, done };
}

export async function stop(process) {
  if (process.child.exitCode === null) process.child.kill("SIGKILL");
  await process.done;
}

export async function ready(process) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (process.child.exitCode !== null) throw new Error("Gateway exited before readiness");
    try {
      const response = await fetch("http://127.0.0.1:8080/healthz", {
        signal: AbortSignal.timeout(100),
      });
      if (response.status === 200) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Gateway readiness timed out");
}
