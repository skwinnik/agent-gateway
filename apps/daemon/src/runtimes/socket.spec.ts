import { chmodSync, existsSync, statSync } from "node:fs";
import { test, expect, vi } from "vite-plus/test";
import { lock } from "../local";
import { inspect, publish } from "../status";
import { testHost } from "./test-host";
import { localCall, publishRuntimes } from "./socket";

test("service owns a separate private socket while disconnected, with no unsafe fallback", async () => {
  const host = testHost(true);
  const controller = new AbortController();
  const context = vi.fn();
  const call = localCall(host, controller.signal, context);
  await call("runtimes.list", {});
  expect(context).toHaveBeenCalledWith("direct");
  const release = lock(host, "daemon");
  await expect(call("runtimes.list", {})).rejects.toMatchObject({ code: "busy" });
  const status = await publish(host, {
    mode: "service",
    state: "disconnected",
    daemonId: crypto.randomUUID(),
  });
  const close = await publishRuntimes(host, "service", controller.signal);
  try {
    expect(statSync(host.runtimeSocket).mode & 0o777).toBe(0o600);
    expect((await call("runtimes.list", {})).runtimes).toEqual([]);
    expect(context).toHaveBeenLastCalledWith("service");
    expect(await inspect(host)).toMatchObject({ state: "disconnected" });
    chmodSync(host.runtimeSocket, 0o666);
    await expect(call("runtimes.list", {})).rejects.toMatchObject({ code: "busy" });
  } finally {
    await close();
    status.close();
    release();
  }
  expect(existsSync(host.runtimeSocket)).toBe(false);
});
