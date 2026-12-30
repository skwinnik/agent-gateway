import { readFileSync, existsSync } from "node:fs";
import { control, type Control } from "../src/control";
import { expect, test, onTestFinished, vi } from "vite-plus/test";
import { gateway } from "../../gateway/test/fixture";
import { home } from "./home";
import { launch } from "../src/launch";
import { readConfig } from "../src/local";
import { inspect } from "../src/status";
import { setup } from "../src/setup";
import type { Manager } from "../src/service";

async function environment() {
  const g = await gateway();
  const id = g.store.create("Test");
  const host = home();
  let installation = "";
  let controller: AbortController | undefined;
  let task: Promise<void> | undefined;
  const service: Manager = {
    installed: () => !!installation,
    running: () => !!controller,
    install: vi.fn((value) => {
      installation = value;
    }),
    start: vi.fn(() => {
      controller = new AbortController();
      task = launch(host, [], controller.signal, installation, g.tls.cert);
    }),
    stop: async () => {
      controller?.abort();
      await task;
      controller = undefined;
    },
    remove: () => {
      installation = "";
    },
  };
  onTestFinished(() => service.stop());
  const flags = () => ["--url", g.url, "--token", g.store.issue(id)];
  const install = (args: string[], timeout = 2000) =>
    setup(host, args, import.meta.filename, new AbortController().signal, {
      service,
      ca: g.tls.cert,
      timeout,
      check: () => {},
    });
  return { g, id, host, service, flags, install };
}

test("direct installation reuses a saved key after failure and rotates only on explicit exchange", async () => {
  const { g, id, host, service, flags, install } = await environment();
  const redeem = vi.spyOn(g.store, "redeem");
  vi.mocked(service.install).mockImplementationOnce(() => {
    throw Error();
  });
  await expect(install(flags())).rejects.toThrow("without a token");
  const first = readConfig(host)!;
  expect(first.daemonId).toBe(id);
  expect(await install([])).toBe(id);
  expect(await install([])).toBe(id);
  expect(service.start).toHaveBeenCalledTimes(1);
  expect(redeem).toHaveBeenCalledTimes(1);
  expect(g.sessions.online(id)).toBe(true);
  await expect(
    install(["--url", g.url, "--token", g.store.issue(g.store.create("Other"))]),
  ).rejects.toThrow("mismatch");
  expect(g.sessions.online(id)).toBe(true);
  expect(readConfig(host)).toEqual(first);
  expect(await install(flags())).toBe(id);
  expect(readConfig(host)?.key).not.toBe(first.key);
  expect(service.start).toHaveBeenCalledTimes(2);
  expect(await inspect(host)).toMatchObject({ mode: "service", state: "online", daemonId: id });
});

test("setup rejects a running foreground daemon before exchange, then installs from disk", async () => {
  const { g, id, host, service, flags, install } = await environment();
  const controller = new AbortController();
  const foreground = launch(host, flags(), controller.signal, undefined, g.tls.cert);
  let pending: string[];
  try {
    await vi.waitFor(() => expect(g.sessions.online(id)).toBe(true));
    pending = flags();
    await expect(install(pending)).rejects.toThrow("foreground");
    expect(service.install).not.toHaveBeenCalled();
    expect(g.sessions.online(id)).toBe(true);
  } finally {
    controller.abort();
    await foreground;
  }
  const raw = readFileSync(host.config, "utf8");
  expect(await install([])).toBe(id);
  expect(readFileSync(host.config, "utf8")).toBe(raw);
  expect(g.store.redeem(pending[3]).daemonId).toBe(id);
});

test("live status from a stale installation cannot satisfy the registration deadline", async () => {
  const { host, g, service, flags, install } = await environment();
  service.install(crypto.randomUUID());
  vi.mocked(service.install).mockImplementationOnce(() => {});
  await expect(install(flags(), 350)).rejects.toThrow(/installed.*timed out.*status and logs/);
  expect((await inspect(host))?.state).toBe("online");
  expect(service.running()).toBe(true);
  expect(g.sessions.online(readConfig(host)!.daemonId)).toBe(true);
});

test("local controls work through an outage and uninstall retains private files", async () => {
  const { g, id, host, service, flags, install } = await environment();
  const operate = (action: Control) => control(host, action, service, () => {});
  await install(flags());
  const config = readConfig(host)!;
  const other = home();
  expect(JSON.parse(await control(other, "status")).service).toBe("absent");
  expect(await control(other, "logs")).toBe("No local logs.");
  expect(await operate("logs")).toContain("online");
  await operate("stop");
  expect(JSON.parse(await operate("status"))).toEqual({ service: "stopped", process: null });
  const controller = new AbortController();
  const task = launch(host, [], controller.signal, undefined, g.tls.cert);
  try {
    await vi.waitFor(async () => expect((await inspect(host))?.state).toBe("online"));
    expect(JSON.parse(await operate("status"))).toMatchObject({
      service: "stopped",
      process: { mode: "run" },
    });
    await expect(operate("start")).rejects.toThrow("foreground");
  } finally {
    controller.abort();
    await task;
  }
  expect(service.running()).toBe(false);
  g.sessions.close();
  g.server.close();
  await operate("start");
  await vi.waitFor(async () =>
    expect(JSON.parse(await operate("status"))).toMatchObject({
      service: "running",
      process: { state: "disconnected" },
    }),
  );
  await operate("restart");
  expect(service.start).toHaveBeenCalledTimes(3);
  await vi.waitFor(async () => expect((await inspect(host))?.state).toBe("disconnected"));
  expect(await operate("logs")).toContain("disconnected");
  const result = await operate("uninstall");
  expect(result).toContain(host.config);
  expect(result).toContain(host.log);
  expect(existsSync(host.entry)).toBe(false);
  expect(service.installed()).toBe(false);
  expect(service.running()).toBe(false);
  expect(readConfig(host)).toEqual(config);
  expect(g.store.authenticate(config).daemonId).toBe(id);
});

test("an explicit systemd stop cancels a pending restart even without a live process", async () => {
  const host = { ...home(), platform: "linux" };
  const stop = vi.fn();
  const service: Manager = {
    installed: () => true,
    running: () => false,
    stop,
    start: vi.fn(),
    install: vi.fn(),
    remove: vi.fn(),
  };
  await control(host, "stop", service, () => {});
  expect(stop).toHaveBeenCalledOnce();
});
