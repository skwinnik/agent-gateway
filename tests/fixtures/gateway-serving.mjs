import { test, expect, vi } from "vite-plus/test";
import { rmSync, readFileSync, writeFileSync, readdirSync, lstatSync, chmodSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { openStore, inspectStore } from "../../packages/process-storage/src/index.ts";
const observer = resolve("tests/fixtures/storage-lifecycle.cjs");
import { gatewayFixture, launch as launchSource, ready, stop } from "../source-fixture.mjs";

function withoutSqliteWarning(stderr) {
  return stderr.replace(
    /^\(node:\d+\) ExperimentalWarning: SQLite is an experimental feature and might change at any time\n\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)\n/gm,
    "",
  );
}

vi.setConfig({ testTimeout: 12000 });
export function gatewayServingTests(revision, administrative = {}, options = {}) {
  const fixture = (bakedRevision) => gatewayFixture(options.entry, bakedRevision);
  const launch = (entry, args, overrides) =>
    launchSource(entry, args, { ...administrative, ...overrides });
  test.each(["SIGTERM", "SIGINT"])("gateway exact contract and clean %s", async (signal) => {
    const { dir, entry } = fixture(revision);
    const process = launch(entry, [], {
      PORT: "9090",
      GATEWAY_REVISION: "b".repeat(40),
      NODE_OPTIONS: `--require=${JSON.stringify(resolve("tests/fixtures/storage-offline.cjs"))}`,
      FORBID_SQLITE: "1",
    });
    try {
      await ready(process);
      for (const [path, body] of [
        ["/healthz", "ok"],
        ["/revision", revision],
      ]) {
        const response = await fetch(`http://127.0.0.1:8080${path}`);
        expect(response.status).toBe(200);
        expect(await response.text()).toBe(body);
      }
      for (const [path, method] of [
        ["/missing", "GET"],
        ["/", "GET"],
        ["/healthz/", "GET"],
        ["/healthz?x=1", "GET"],
        ["/revision?", "GET"],
        ["/HEALTHZ", "GET"],
        ["/healthz", "POST"],
        ["/revision", "HEAD"],
        ["/healthz", "OPTIONS"],
      ]) {
        expect((await fetch(`http://127.0.0.1:8080${path}`, { method })).status).toBe(404);
      }
      process.child.kill(signal);
      expect(await process.done).toMatchObject({ code: 0, signal: null, stderr: "" });
    } finally {
      await stop(process);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test.each([
    ...["startup", "ready"].flatMap((phase) =>
      ["SIGINT", "SIGTERM"].flatMap((signal) =>
        [false, true].map((failClose) => ({ phase, signal, failClose })),
      ),
    ),
    { phase: "ready", signal: "SIGKILL", failClose: false },
  ])(
    "configured gateway durable restart: $phase $signal cleanup failure=$failClose",
    async ({ phase, signal, failClose }) => {
      const { dir, entry } = fixture();
      const stateDir = join(dir, "state");
      const store = openStore({ role: "gateway", stateDir, create: true });
      expect(store.metadata.synchronous).toBe(2);
      store.close();
      const initial = inspectStore({ role: "gateway", stateDir });
      const events = join(dir, "events");
      const child = launch(entry, ["--state-dir", stateDir], {
        NODE_OPTIONS: `--require=${JSON.stringify(observer)}`,
        STORAGE_EVENTS: events,
        ...(phase === "startup" ? { STARTUP_SIGNAL: signal } : {}),
        ...(failClose ? { FAIL_CLOSE: "1" } : {}),
      });
      let restarted;
      try {
        if (phase === "ready") {
          await ready(child);
          expect(readFileSync(events, "utf8").trim().split("\n")).toEqual([
            "reader-close-attempt",
            "reader-closed",
            "committed",
            "ready",
          ]);
          for (const name of readdirSync(stateDir))
            expect(lstatSync(join(stateDir, name)).mode & 0o777).toBe(0o600);
          child.child.kill(signal);
        }
        const result = await child.done;
        expect
          .soft(result)
          .toMatchObject(
            signal === "SIGKILL"
              ? { code: null, signal }
              : { code: failClose ? 1 : 0, signal: null },
          );
        const recorded = readFileSync(events, "utf8").trim().split("\n");
        expect(recorded.filter((event) => event === "committed")).toHaveLength(1);
        for (const event of ["reader-close-attempt", "reader-closed"])
          expect(recorded.filter((value) => value === event)).toHaveLength(1);
        expect(recorded).not.toContain("unexpected-database-open");
        if (phase === "startup") {
          expect(recorded).toContain(`startup-signal:${signal}`);
          expect(recorded.indexOf("committed")).toBeLessThan(
            recorded.indexOf(`startup-signal:${signal}`),
          );
          expect(recorded.indexOf(`startup-signal:${signal}`)).toBeLessThan(
            recorded.indexOf("writer-close-attempt"),
          );
        }
        for (const event of ["writer-close-attempt", "writer-closed"])
          expect
            .soft(recorded.filter((value) => value === event))
            .toHaveLength(signal === "SIGKILL" ? 0 : 1);
        expect
          .soft(withoutSqliteWarning(result.stderr))
          .toBe(failClose ? "gateway: storage cleanup failed\n" : "");
        await expect(
          fetch("http://127.0.0.1:8080/healthz", { signal: AbortSignal.timeout(500) }),
        ).rejects.toThrow();
        for (const name of readdirSync(stateDir))
          expect(lstatSync(join(stateDir, name)).mode & 0o777).toBe(0o600);
        const recovered = inspectStore({ role: "gateway", stateDir });
        expect(recovered).toMatchObject({ ...initial, generation: initial.generation + 1 });
        restarted = launch(entry, ["--state-dir", stateDir]);
        await ready(restarted);
        restarted.child.kill("SIGTERM");
        expect(await restarted.done).toMatchObject({ code: 0, signal: null });
        expect(inspectStore({ role: "gateway", stateDir })).toMatchObject({
          ...initial,
          generation: initial.generation + 2,
        });
      } finally {
        await stop(child);
        if (restarted) await stop(restarted);
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
  test.each(["SIGINT", "SIGTERM"])(
    "configured gateway stops during pending import on %s event",
    async (signal) => {
      const { dir, entry } = fixture();
      const stateDir = join(dir, "state");
      openStore({ role: "gateway", stateDir, create: true }).close();
      const initial = inspectStore({ role: "gateway", stateDir });
      const events = join(dir, "events");
      const child = launch(entry, ["--state-dir", stateDir], {
        NODE_OPTIONS: `--require=${JSON.stringify(observer)}`,
        STORAGE_EVENTS: events,
        STOP_DURING_IMPORT: signal,
      });
      try {
        const result = await child.done;
        expect(result).toMatchObject({ code: 0, signal: null, stdout: "" });
        expect(withoutSqliteWarning(result.stderr)).toBe("");
        expect(readFileSync(events, "utf8")).toBe("import-stop\nsignal-listeners:0\n");
        expect(inspectStore({ role: "gateway", stateDir })).toEqual(initial);
        await expect(
          fetch("http://127.0.0.1:8080/healthz", { signal: AbortSignal.timeout(500) }),
        ).rejects.toThrow();
      } finally {
        await stop(child);
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
  test.each(["missing", "corrupt", "unwritable", "busy"])(
    "configured gateway rejects %s before listening",
    async (scenario) => {
      const { dir, entry } = fixture();
      const stateDir = join(dir, "state");
      let store;
      if (scenario !== "missing") {
        store = openStore({ role: "gateway", stateDir, create: true });
        if (scenario !== "busy") {
          store.close();
          store = undefined;
        }
        if (scenario === "corrupt")
          writeFileSync(join(stateDir, "state.sqlite"), "synthetic corrupt data");
        if (scenario === "unwritable") chmodSync(join(stateDir, "state.sqlite"), 0o400);
      }
      const child = launch(entry, ["--state-dir", stateDir]);
      try {
        const result = await child.done;
        expect(result).toMatchObject({ code: 1, signal: null, stdout: "" });
        expect(result.stderr).toContain("gateway: storage unavailable");
        expect(result.stderr).not.toContain(stateDir);
        await expect(fetch("http://127.0.0.1:8080/healthz")).rejects.toThrow();
      } finally {
        await stop(child);
        store?.close();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
  test.each(["bind", "listen", "startup", "normal", "close failure", "signal close failure"])(
    "configured gateway closes resources on %s",
    async (scenario) => {
      const { dir, entry } = fixture();
      const stateDir = join(dir, "state");
      openStore({ role: "gateway", stateDir, create: true }).close();
      let blocker;
      if (scenario === "bind") {
        blocker = createServer();
        await new Promise((resolve) => blocker.listen(8080, "0.0.0.0", resolve));
      }
      const events = join(dir, "events");
      const child = launch(entry, ["--state-dir", stateDir], {
        NODE_OPTIONS: `--require=${JSON.stringify(observer)}`,
        STORAGE_EVENTS: events,
        ...(scenario === "listen" ? { FAIL_LISTEN: "1" } : {}),
        ...(scenario === "startup" ? { FAIL_CREATE_SERVER: "1" } : {}),
        ...(["normal", "close failure"].includes(scenario) ? { NORMAL_CLOSE: "1" } : {}),
        ...(scenario.includes("close failure") ? { FAIL_CLOSE: "1" } : {}),
      });
      try {
        if (scenario === "signal close failure") {
          // The inspection connection also closes; enable failure only for the writer.
          await ready(child);
          child.child.kill("SIGTERM");
        }
        const result = await child.done;
        expect(result).toMatchObject({ code: scenario === "normal" ? 0 : 1, signal: null });
        expect(result.stderr).not.toMatch(/Synthetic private|Error:|at /);
        const recorded = readFileSync(events, "utf8").trim().split("\n");
        expect(recorded).toContain("committed");
        expect(recorded).not.toContain("unexpected-database-open");
        for (const event of [
          "reader-close-attempt",
          "reader-closed",
          "writer-close-attempt",
          "writer-closed",
        ])
          expect(recorded.filter((value) => value === event)).toHaveLength(1);
        const reopened = openStore({ role: "gateway", stateDir });
        reopened.close();
      } finally {
        await stop(child);
        if (blocker) await new Promise((resolve) => blocker.close(resolve));
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  test("gateway rejects configured argument variants before storage and network", async () => {
    const { dir, entry } = fixture();
    try {
      for (const args of [
        ["unknown"],
        ["--help", "extra"],
        ["--state-dir"],
        ["--state-dir", "relative"],
        ["--state-dir", dir, "--state-dir", dir],
        ["--state-dir", dir, "--role", "telegram"],
        ["--state-dir", dir, "extra"],
        ["--role", "gateway"],
        ["--state-dir=" + dir],
      ]) {
        const result = await launch(entry, args, {
          NODE_OPTIONS: `--require=${JSON.stringify(resolve("tests/fixtures/storage-offline.cjs"))}`,
          FORBID_SQLITE: "1",
        }).done;
        expect(result).toMatchObject({ code: 1, signal: null, stdout: "" });
        expect(result.stderr).toBe(
          "Invalid arguments. Usage: gateway [--state-dir <absolute-directory>]\n",
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
