import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import assert from "node:assert/strict";

let acceptedEntry;
const revisions = new Map();
const diagnosticEntries = new Set();
let resourcesFile;
let resourcesDir;
function prepareResources() {
  if (resourcesFile) return resourcesFile;
  resourcesDir = mkdtempSync(join(tmpdir(), "gateway-resources-"));
  const file = join(resourcesDir, "resources.json");
  const child = spawnSync(
    process.execPath,
    [resolve("tests/fixtures/prepare-gateway-resources.ts"), file],
    {
      env: {},
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 4096,
    },
  );
  if (child.status !== 0) throw new Error("Gateway resource preparation failed");
  resourcesFile = file;
  return file;
}
export function gatewayResourceFixture() {
  return JSON.parse(readFileSync(prepareResources(), "utf8"));
}
process.on("exit", () => {
  if (resourcesDir) rmSync(resourcesDir, { recursive: true, force: true });
});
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
  assert.ok(["gateway", "agent-host", "telegram"].includes(app), "Unknown application");
  const dir = mkdtempSync(join(tmpdir(), "app-test-"));
  try {
    const bundled = process.env.STORAGE_BUNDLES === "1";
    const entry = join(dir, bundled ? "index.mjs" : "index.ts");
    if (bundled) cpSync(resolve(`apps/${app}/dist/index.mjs`), entry);
    else
      symlinkSync(
        resolve(
          app === "gateway"
            ? "tests/fixtures/gateway-source-launcher.ts"
            : `apps/${app}/src/index.ts`,
        ),
        entry,
      );
    if (app === "gateway" && !bundled) {
      prepareResources();
      revisions.set(entry, revision);
    }
    if (app !== "gateway") diagnosticEntries.add(entry);
    return { dir, entry };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

export function launch(entry, args = [], overrides = {}, { childLifetime } = {}) {
  assert.ok(
    childLifetime === undefined ||
      childLifetime === "bulkEnrollmentAndPagination" ||
      childLifetime === "tunnelAcceptance",
    "Unknown child lifetime",
  );
  if (acceptedEntry) assert.ok(entry === acceptedEntry, "Launch must use the accepted entry");
  const started = performance.now();
  const sourceRevision = revisions.get(entry);
  const child = spawn(process.execPath, [entry, ...args], {
    cwd: tmpdir(),
    env: {
      PATH: "/usr/bin:/bin",
      ...(sourceRevision === undefined
        ? {}
        : {
            SOURCE_FIXTURE_REVISION: String(sourceRevision),
            SOURCE_RESOURCES_FILE: resourcesFile,
          }),
      ...overrides,
      ...(diagnosticEntries.has(entry)
        ? {
            NODE_OPTIONS: `--require=${JSON.stringify(resolve("tests/fixtures/diagnostic-ready.cjs"))} ${typeof overrides.NODE_OPTIONS === "string" ? overrides.NODE_OPTIONS : ""}`,
          }
        : {}),
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  if (acceptedEntry && child.spawnargs[1] !== acceptedEntry) {
    child.kill("SIGKILL");
    throw new Error("Launch did not use the accepted entry");
  }
  let readyAt = started;
  child.on("message", (message) => {
    if (message && typeof message === "object" && message.ready === true)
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
    const timer = setTimeout(
      () => child.kill("SIGKILL"),
      childLifetime === "tunnelAcceptance"
        ? 180000
        : childLifetime === "bulkEnrollmentAndPagination"
          ? 30000
          : 7500,
    );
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
  // Source startup includes real module and storage initialization under CI load.
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline) {
    if (process.child.exitCode !== null || process.child.signalCode !== null)
      throw new Error("Gateway exited before readiness");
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
