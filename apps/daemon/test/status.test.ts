import { readFileSync, statSync } from "node:fs";
import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:https";
import { WebSocketServer } from "ws";
import { test, expect, vi } from "vite-plus/test";
import { codes } from "@agent-gateway/protocol";
import { lock, account, privatePath } from "../src/local";
import { inspect, publish } from "../src/status";
import { runtime } from "../src/runtime";
import { certificate, listen } from "../../gateway/test/fixture";
import { home } from "./home";

test("both modes contend for one lock and status is live and account-local", async () => {
  const host = home();
  const other = home();
  const release = lock(host, "runtime");
  const daemonId = crypto.randomUUID();
  const status = await publish(host, { mode: "run", daemonId, state: "connecting" });
  try {
    expect(() => lock(host, "runtime")).toThrow("already running");
    lock(other, "runtime")();
    expect(await inspect(other)).toBeUndefined();
    expect(statSync(host.socket).mode & 0o777).toBe(0o600);
    expect(await inspect(host)).toMatchObject({
      mode: "run",
      pid: process.pid,
      state: "connecting",
      daemonId,
    });
    const foreign = account({ uid: host.uid + 1, username: "other", homedir: host.home });
    expect(() => privatePath(foreign, host.dir, true)).toThrow("owner-only");
  } finally {
    status.close();
    release();
  }
  expect(await inspect(host)).toBeUndefined();
  lock(host, "runtime")();
});

test("an untrusted error body never reaches status or logs", async () => {
  const host = home();
  const tls = certificate();
  const server = createServer(tls);
  const wss = new WebSocketServer({ server });
  const port = await listen(server);
  const key = "dk_" + "x".repeat(43);
  const daemonId = crypto.randomUUID();
  const config = { url: "wss://127.0.0.1:" + port, daemonId, key, headers: ["X-Test: secret"] };
  wss.on("connection", (ws) =>
    ws.on("message", () =>
      ws.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          error: { code: codes.rejectedKey, message: key + " secret" },
        }),
      ),
    ),
  );
  const release = lock(host, "runtime");
  const status = await publish(
    host,
    { mode: "service", daemonId, state: "connecting" },
    "instance",
  );
  const controller = new AbortController();
  const task = runtime(config, "service", controller.signal, status.report, { ca: tls.cert });
  try {
    await vi.waitFor(async () =>
      expect(await inspect(host)).toMatchObject({
        state: "action-required",
        installation: "instance",
      }),
    );
    const output = readFileSync(host.log, "utf8") + JSON.stringify(await inspect(host));
    expect(output).toContain("replacement");
    expect(output).not.toContain(key);
    expect(output).not.toContain("secret");
  } finally {
    controller.abort();
    await task;
    status.close();
    release();
    wss.close();
    server.close();
  }
});

test("a crash leaves neither an active lock nor a live status", async () => {
  const host = home();
  const child = fork("apps/daemon/test/crash.ts", [host.dir], { execArgv: [] });
  try {
    await once(child, "message");
    expect(() => lock(host, "runtime")).toThrow("already running");
  } finally {
    child.kill("SIGKILL");
    await once(child, "exit");
  }
  expect(await inspect(host)).toBeUndefined();
  const release = lock(host, "runtime");
  const live = await publish(host, {
    mode: "service",
    daemonId: crypto.randomUUID(),
    state: "connecting",
  });
  live.close();
  release();
});
