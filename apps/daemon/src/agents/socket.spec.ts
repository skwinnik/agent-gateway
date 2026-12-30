import { chmodSync, existsSync, statSync } from "node:fs";
import { test, expect, vi } from "vite-plus/test";
import { lock } from "../local";
import { inspect, publish } from "../status";
import { testHost } from "./test-host";
import { localCall, publishAgents } from "./socket";

test("service owns a separate private socket while disconnected, with no unsafe fallback", async () => {
  const host = testHost();
  const controller = new AbortController();
  const context = vi.fn();
  const call = localCall(host, controller.signal, context);
  await call("agents.list", {});
  expect(context).toHaveBeenCalledWith("direct");
  const release = lock(host, "runtime");
  await expect(call("agents.list", {})).rejects.toMatchObject({ code: "busy" });
  const status = await publish(host, {
    mode: "service",
    state: "disconnected",
    daemonId: crypto.randomUUID(),
  });
  const close = await publishAgents(host, "service", controller.signal);
  try {
    expect(statSync(host.agentSocket).mode & 0o777).toBe(0o600);
    expect((await call("agents.list", {})).agents).toEqual([]);
    expect(context).toHaveBeenLastCalledWith("service");
    expect(await inspect(host)).toMatchObject({ state: "disconnected" });
    chmodSync(host.agentSocket, 0o666);
    await expect(call("agents.list", {})).rejects.toMatchObject({ code: "busy" });
  } finally {
    await close();
    status.close();
    release();
  }
  expect(existsSync(host.agentSocket)).toBe(false);
});
