import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";

export function fixture(app, revision = "a".repeat(40)) {
  const dir = mkdtempSync(join(tmpdir(), "app-test-"));
  try {
    const bundled = process.env.STORAGE_BUNDLES === "1";

    if (!bundled) {
      for (const name of ["gateway-probes", "process-storage"]) {
        const shared = join(dir, "node_modules/@agent-gateway", name);
        mkdirSync(shared, { recursive: true });
        cpSync(`packages/${name}/src`, join(shared, "src"), { recursive: true });
        cpSync(`packages/${name}/package.json`, join(shared, "package.json"));
      }
    }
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
  const started = performance.now();
  const child = spawn(process.execPath, [entry, ...args], {
    cwd: tmpdir(),
    env: { PATH: "/usr/bin:/bin", ...overrides },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let readyAt;
  child.on("message", () => {
    readyAt = performance.now();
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
