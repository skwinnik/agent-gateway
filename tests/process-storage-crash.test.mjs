import { test, expect } from "vite-plus/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";

const worker = new URL("./fixtures/process-storage-worker.mjs", import.meta.url);
for (const gate of ["before-commit", "after-commit", "after-ack"]) {
  test("SIGKILL at " + gate + " recovers complete durable transactions", async () => {
    const root = mkdtempSync(join(tmpdir(), "storage-crash-"));
    const file = join(root, "fixture.sqlite");
    const child = spawn(process.execPath, [worker.pathname, file, gate], {
      env: {},
      stdio: ["pipe", "pipe", "pipe", "pipe"],
    });
    const exit = once(child, "exit");
    let records = "",
      errors = "",
      acknowledgements = "";
    child.stdout.on("data", (b) => (records += b));
    child.stderr.on("data", (b) => (errors += b));
    child.stdio[3].on("data", (b) => (acknowledgements += b));
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Missing crash gate: " + records + errors)),
          5000,
        );
        const check = () => {
          if (
            records.includes("GATE " + gate) &&
            (gate !== "after-ack" || acknowledgements.includes("ACK attempt"))
          ) {
            clearTimeout(timer);
            resolve();
          }
        };
        child.stdout.on("data", check);
        child.stdio[3].on("data", check);
        child.once("exit", () => {
          clearTimeout(timer);
          reject(new Error("Worker exited before gate: " + errors));
        });
      });
      expect(acknowledgements.includes("ACK attempt")).toBe(gate === "after-ack");
      child.kill("SIGKILL");
      expect((await exit)[1]).toBe("SIGKILL");
      const reader = spawnSync(process.execPath, [worker.pathname, file, "read"], {
        env: {},
        encoding: "utf8",
      });
      expect(reader.status, reader.stderr).toBe(0);
      const state = JSON.parse(reader.stdout);
      expect(state.identity).toBe("synthetic-storage-fixture-v1");
      expect(state.baseline).toEqual({ parents: 1, children: 2 });
      expect(state.attempt).toEqual(
        gate === "before-commit" ? { parents: 0, children: 0 } : { parents: 1, children: 2 },
      );
    } finally {
      child.kill("SIGKILL");
      await exit;
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test("pinned standard reader WAL survives real writer crash and quiescent reopen", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { lstatSync, readFileSync } = await import("node:fs");
  const { openStore, inspectStore } = await import("../packages/process-storage/src/index.mjs");
  const root = mkdtempSync(join(tmpdir(), "storage-pinned-"));
  const stateDir = join(root, "state");
  const file = join(stateDir, "state.sqlite");
  const child = spawn(
    process.execPath,
    [new URL("./fixtures/process-storage-pinned.mjs", import.meta.url).pathname, stateDir],
    { env: {}, stdio: ["pipe", "pipe", "pipe"] },
  );
  const exit = once(child, "exit");
  let output = "";
  let errors = "";
  child.stderr.on("data", (b) => (errors += b));
  child.stdout.on("data", (b) => (output += b));
  const gate = (message) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Missing pinned reader gate: " + output + errors)),
        60000,
      );
      const check = () => {
        if (output.includes(message)) {
          clearTimeout(timer);
          child.stdout.off("data", check);
          resolve();
        }
      };
      child.stdout.on("data", check);
      check();
    });
  let reader;
  try {
    await gate("READY");
    reader = new DatabaseSync(file, { readOnly: true });
    reader.exec("BEGIN");
    const baseline = reader.prepare("SELECT identity, generation FROM storage_metadata").get();
    expect(baseline.generation).toBe(1);
    child.stdin.write("x");
    await gate("ACK 2201");
    expect(lstatSync(file + "-wal").size).toBeGreaterThan(8 * 1024 * 1024);
    child.kill("SIGKILL");
    expect((await exit)[1]).toBe("SIGKILL");
    expect(() => inspectStore({ role: "gateway", stateDir })).toThrow(/busy/);
    expect(() => openStore({ role: "gateway", stateDir })).toThrow(/busy/);
    reader.exec("ROLLBACK");
    reader.close();
    reader = null;
    expect(lstatSync(file + "-wal").size).toBeGreaterThan(8 * 1024 * 1024);
    const paths = [file, file + "-wal", file + "-shm"];
    const before = paths.map((path) => readFileSync(path));
    expect(inspectStore({ role: "gateway", stateDir })).toMatchObject({
      identity: baseline.identity,
      generation: 2201,
    });
    expect(paths.map((path) => readFileSync(path))).toEqual(before);
    const reopened = openStore({ role: "gateway", stateDir });
    expect(reopened.metadata).toMatchObject({ identity: baseline.identity, generation: 2202 });
    reopened.close();
  } finally {
    reader?.close();
    child.kill("SIGKILL");
    await exit;
    rmSync(root, { recursive: true, force: true });
  }
}, 90000);
