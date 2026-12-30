import { EventEmitter } from "node:events";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type WebSocket from "ws";
import { testHost } from "./runtimes/test-host";
import { writePrivate } from "./local";
import { operate } from "./runtimes/operations";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { connect, exchange, Rejection } from "./connection";
import { backoff, runDaemon, listenForRuntimes, type Status } from "./daemon-loop";

const manifest = vi.hoisted(() => ({ version: "" }));
vi.mock("../package.json", () => manifest);

vi.mock("./connection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./connection")>()),
  connect: vi.fn(),
  exchange: vi.fn(),
}));

const daemonId = crypto.randomUUID();
const config = {
  daemonId,
  key: "dk_" + "a".repeat(43),
  headers: ["X-Access: private"],
  url: "wss://example.test/ws",
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

test("retry delay grows exponentially with jitter and a one-minute cap", () => {
  const random = vi.spyOn(Math, "random").mockReturnValue(0);
  expect([0, 1, 2, 100].map(backoff)).toEqual([500, 1000, 2000, 30000]);
  random.mockReturnValue(0.9);
  expect(backoff(100)).toBe(57000);
});

test.each(["run", "service"] as const)(
  "%s authenticates before registration and resets backoff when online",
  async (mode) => {
    const pkg = await vi.importActual<typeof import("../package.json")>("../package.json");
    const version = mode === "run" ? pkg.version : "0.2.4-canary.42";
    manifest.version = version;
    vi.spyOn(Math, "random").mockReturnValue(0);
    const controller = new AbortController();
    const states: Status["state"][] = [];
    const waits: number[] = [];
    vi.mocked(connect, { partial: true })
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValueOnce({ readyState: 3, OPEN: 1, terminate: vi.fn() });
    vi.mocked(exchange).mockResolvedValue({ daemonId });
    await runDaemon(config, mode, controller.signal, ({ state }) => states.push(state), {
      sleep: async (ms) => {
        waits.push(ms);
        if (waits.length === 2) controller.abort();
      },
    });
    expect(states).toEqual(["connecting", "disconnected", "connecting", "online", "disconnected"]);
    expect(vi.mocked(exchange).mock.calls.map(([, rpc]) => rpc.method)).toEqual([
      "daemon.auth",
      "daemon.register",
    ]);
    expect(connect).toHaveBeenLastCalledWith(config, controller.signal, undefined, false);
    expect(vi.mocked(exchange).mock.calls[1][1]).toMatchObject({
      method: "daemon.register",
      params: { version },
    });
    expect(waits).toEqual([500, 500]);
  },
);

test("a rejected key suspends retries until the operator stops the daemon", async () => {
  const controller = new AbortController();
  const sleep = vi.fn(async () => controller.abort());
  const statuses: Status[] = [];
  vi.mocked(connect, { partial: true }).mockResolvedValue({ terminate: vi.fn() });
  vi.mocked(exchange).mockRejectedValueOnce(new Rejection("rejectedKey"));
  await runDaemon(
    config,
    "service",
    controller.signal,
    (status) => {
      statuses.push(status);
      if (status.state === "action-required") queueMicrotask(() => controller.abort());
    },
    { sleep },
  );
  expect(statuses.at(-1)).toMatchObject({
    state: "action-required",
    error: expect.stringContaining("replacement"),
  });
  expect(exchange).toHaveBeenCalledOnce();
  expect(sleep).not.toHaveBeenCalled();
});
test("losing a registration aborts only its remote checks and drains child processes", async () => {
  const host = testHost();
  const TRACE = join(host.home, "remote");
  const localTrace = join(host.home, "local");
  const args = [join(import.meta.dirname, "runtimes/fixture.ts")];
  writePrivate(
    host.runtimes,
    JSON.stringify({
      runtimes: {
        remote: { command: process.execPath, args, env: { MODE: "hang", TRACE } },
        local: { command: process.execPath, args, env: { MODE: "hang", TRACE: localTrace } },
      },
    }),
  );
  const root = new AbortController();
  const peer = Object.assign(new EventEmitter() as WebSocket, { send: vi.fn() });
  const drain = listenForRuntimes(peer, host, root.signal);
  const request = {
    jsonrpc: "2.0",
    id: crypto.randomUUID(),
    method: "runtimes.check",
    params: { runtimeId: "remote" },
  } as const;
  peer.emit("message", Buffer.from(JSON.stringify(request)), false);
  const local = operate(host, { ...request, params: { runtimeId: "local" } }, root.signal);
  try {
    await expect
      .poll(() => existsSync(TRACE + ".pid") && existsSync(localTrace + ".pid"))
      .toBe(true);
    peer.emit("close");
    await drain();
    expect(peer.send).not.toHaveBeenCalled();
    expect(readdirSync(host.dir).filter((file) => file.startsWith("check-"))).toHaveLength(1);
  } finally {
    root.abort();
    await expect(local).rejects.toMatchObject({ code: "cancelled" });
    await drain();
  }
  expect(readdirSync(host.dir).filter((file) => file.startsWith("check-"))).toHaveLength(0);
});
