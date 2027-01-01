import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { worktree, provision } from "@agent-gateway/development";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { startDevelopment } from "../../gateway/src/dev";
import { command } from "../../gateway/src/admin";
import { account, readConfig, writePrivate } from "./local";
import { inspect } from "./status";
import { runDevelopment } from "./dev";

function fixture() {
  const root = mkdtempSync("/tmp/dev-daemon-");
  const tree = worktree(root);
  const dirs = new Set([root, dirname(tree.admin)]);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => {
    vi.restoreAllMocks();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });
  function host(id?: string) {
    const paths = tree.daemon(id);
    dirs.add(dirname(paths.socket));
    return account(undefined, undefined, paths);
  }
  const main = host();
  const run = (args: string[] = []) => runDevelopment(root, args, AbortSignal.timeout(5000));
  async function start(args: string[] = [], id?: string) {
    const target = host(id);
    const controller = new AbortController();
    const running = runDevelopment(root, args, controller.signal);
    async function stop() {
      controller.abort();
      await running;
    }
    onTestFinished(stop);
    await Promise.race([
      running,
      expect.poll(async () => (await inspect(target))?.state, { timeout: 4000 }).toBe("online"),
    ]);
    return stop;
  }
  return { root, tree, main, host, log, errors, run, start };
}

test("default enrollment reuses credentials and rediscovers the worktree on a new port", async () => {
  const { root, tree, main, log, errors, run, start } = fixture();
  await expect(run()).rejects.toThrow("pnpm dev:gateway");
  expect(existsSync(main.config)).toBe(false);
  let app = await startDevelopment({ root, port: 0, managementPort: 0 });
  onTestFinished(() => app.close());
  const pem = join(tree.gateway, "loopback-127.0.0.1-" + new URL(app.url).port + ".pem");
  chmodSync(pem, 0o644);
  await expect(run()).rejects.toThrow("certificate");
  chmodSync(pem, 0o600);
  const first = start();
  await expect(run()).rejects.toThrow("command is in progress");
  const stop = await first;
  const initial = readConfig(main)!;
  expect(initial.url).toBe(app.url);
  await expect(run()).rejects.toThrow("already running");
  const port = Number(new URL(app.url).port);
  await app.close();
  const visited = vi.fn();
  const other = createServer((s) => {
    visited();
    s.destroy();
  }).listen(port, "127.0.0.1");
  await once(other, "listening");
  onTestFinished(() => {
    other.close();
  });
  app = await startDevelopment({ root });
  expect(app.url).not.toBe(initial.url);
  await expect.poll(() => readConfig(main)?.url, { timeout: 8000 }).toBe(app.url);
  expect(visited).not.toHaveBeenCalled();
  await stop();
  expect(existsSync(main.socket)).toBe(false);
  expect(existsSync(main.runtimeSocket)).toBe(false);
  const restart = await start();
  expect(readConfig(main)).toEqual({ ...initial, url: app.url });
  const records = await (await fetch(app.dashboard + "/api/v1/daemons")).json();
  expect(records.daemons).toHaveLength(1);
  expect(records.daemons[0]).toMatchObject({ state: "online", daemonId: initial.daemonId });
  await restart();
  expect(
    JSON.stringify([log.mock.calls, errors.mock.calls, readFileSync(main.log, "utf8")]),
  ).not.toMatch(/st_[\w-]{43}|dk_[\w-]{43}/);
}, 16000);

test("lost tokens and revoked keys require deliberate replacement for the same ID", async () => {
  const { root, tree, main, run, start, errors } = fixture();
  const app = await startDevelopment({ root, port: 0, managementPort: 0 });
  onTestFinished(() => app.close());
  const { daemonId } = await provision(tree, new AbortController().signal);
  await expect(run()).rejects.toThrow("reconnect " + daemonId);
  const admin = (args: string[]) => command(tree.gateway, args, tree.admin);
  const replacement = async () => {
    const text = await admin(["reconnect", daemonId, "run"]);
    return ["--url", app.url, "--id", daemonId, "--token", text.match(/--token '([^']+)'/)![1]];
  };
  const stop = await start(await replacement());
  const first = readConfig(main)!;
  await admin(["revoke", daemonId]);
  await expect
    .poll(async () => (await inspect(main))?.state, { timeout: 5000 })
    .toBe("action-required");
  expect(errors.mock.calls.flat().join(" ")).toContain("reconnect " + daemonId);
  await stop();
  expect(readConfig(main)).toEqual(first);
  const stopReplacement = await start(await replacement());
  await stopReplacement();
  expect(readConfig(main)?.key).not.toBe(first.key);
  await fetch(app.dashboard + "/api/v1/daemons/" + daemonId, { method: "DELETE" });
  await expect(run()).rejects.toThrow("deleted");
}, 12000);

test("manual commands pin the issued ID and cannot replace the default daemon", async () => {
  const { root, main, host, run, start } = fixture();
  const app = await startDevelopment({ root, port: 0, managementPort: 0 });
  onTestFinished(() => app.close());
  const auto = await start();
  const original = readConfig(main);
  const { daemonId, command: line } = await (
    await fetch(app.dashboard + "/api/v1/daemons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Local", mode: "run" }),
    })
  ).json();
  const manual = host(daemonId);
  const token = line.match(/--token '([^']+)'/)[1];
  const wrongId = crypto.randomUUID();
  host(wrongId);
  const args = ["--url", app.url, "--token", token, "--id", daemonId];
  await expect(run([...args, "--id", daemonId])).rejects.toThrow("complete");
  await expect(run(args.slice(0, 4))).rejects.toThrow("complete");
  await expect(run(["--url", app.url + "/other", ...args.slice(2)])).rejects.toThrow(
    "Wrong worktree",
  );
  await expect(run([...args.slice(0, 5), wrongId])).rejects.toThrow("mismatch");
  const definition = JSON.stringify({ runtimes: { onlymanual: { command: "/bin/echo" } } });
  writePrivate(manual.runtimes, definition);
  const stop = await start(args, daemonId);
  const list = async (id: string) =>
    (await (await fetch(app.dashboard + "/api/v1/daemons/" + id + "/runtimes")).json()).runtimes;
  const pi = (dir: string) => ({
    runtimeId: "builtin:pi",
    builtin: true,
    workspaceRoot: join(dir, "pi-workspaces"),
  });
  expect(await list(daemonId)).toMatchObject([pi(manual.dir), { runtimeId: "onlymanual" }]);
  expect(await list(original!.daemonId)).toEqual([pi(main.dir)]);
  expect((await inspect(main))?.state).toBe("online");
  expect(readConfig(manual)?.daemonId).toBe(daemonId);
  await stop();
  await expect(run(args)).rejects.toThrow("expired token");
  const stopResumed = await start(["--id", daemonId], daemonId);
  await stopResumed();
  await auto();
  expect(readConfig(main)).toEqual(original);
}, 10000);

test("runtime commands select the requested profile even offline", async () => {
  const { main, host, run, log } = fixture();
  const id = crypto.randomUUID();
  const manual = host(id);
  writePrivate(
    manual.runtimes,
    JSON.stringify({ runtimes: { onlymanual: { command: "/bin/echo" } } }),
  );
  await run(["runtimes", "list"]);
  expect(log).toHaveBeenCalledWith(
    expect.stringContaining("builtin:pi built-in Pi " + join(main.dir, "pi-workspaces")),
  );
  expect(log).not.toHaveBeenCalledWith(expect.stringContaining("onlymanual"));
  await run(["--id", id, "runtimes", "list"]);
  expect(log).toHaveBeenCalledWith(expect.stringContaining("onlymanual"));
  const shared = {
    command: process.execPath,
    args: [join(import.meta.dirname, "runtimes", "fixture.ts")],
  };
  for (const host of [main, manual])
    writePrivate(host.runtimes, JSON.stringify({ runtimes: { sample: shared } }));
  await run(["--id", id, "runtimes", "check", "sample"]);
  expect(existsSync(manual.runtimeChecks)).toBe(true);
  expect(existsSync(main.runtimeChecks)).toBe(false);
  expect(existsSync(main.config)).toBe(false);
});
