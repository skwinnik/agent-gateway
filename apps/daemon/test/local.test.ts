import { chmodSync, writeFileSync, existsSync } from "node:fs";
import { userInfo } from "node:os";
import { checkService } from "../src/system";
import { expect, test, vi } from "vite-plus/test";
import { account, lock, storage, preflight } from "../src/local";
import { Store } from "../../gateway/src/store";

import { home } from "./home";

test("preflight checks OS, identity, storage and concurrent commands", () => {
  expect(() => account(userInfo(), "win32")).toThrow("macOS or Linux");
  expect(() => account({ ...userInfo(), uid: 0 })).toThrow("non-root");
  const host = home();
  const release = lock(host, "command");
  expect(() => lock(host, "command")).toThrow("in progress");
  release();
  lock(host, "command")();
  chmodSync(host.dir, 0o755);
  expect(() => storage(host)).toThrow("owner-only");
});

test.each(["run", "setup"] as const)("%s validates launch before consuming any token", (mode) => {
  const host = home();
  const store = new Store(":memory:");
  const id = store.create("Test");
  const token = store.issue(id);
  const url = "wss://example.test/gateway";
  const args = ["--url", url, "--token", token];
  const check = vi.fn(() => {
    throw Error("denied elevation");
  });
  for (const flags of [
    [],
    ["--token", token],
    ["--url", url],
    [...args, "--token", token],
    [...args, "--header", "Host: hidden"],
    [...args, "--invalid", "hidden"],
  ])
    expect(() => preflight(host, mode, flags, check)).toThrow();
  expect(check).not.toHaveBeenCalled();
  if (mode === "setup") {
    expect(() => preflight(host, mode, args, check)).toThrow("denied");
    expect(() =>
      preflight(host, mode, args, () => {
        throw Error("unsupported service manager");
      }),
    ).toThrow("unsupported");
  } else {
    expect(preflight(host, mode, args, check).url).toBe(url);
    expect(check).not.toHaveBeenCalled();
  }
  const credentials = store.redeem(token);
  const replacement = store.issue(id);
  writeFileSync(host.config, JSON.stringify({ ...credentials, url, headers: ["X-Test: secret"] }), {
    mode: 0o600,
  });
  expect(() =>
    preflight(host, mode, ["--url", "wss://elsewhere", "--token", replacement], check),
  ).toThrow("differs");
  expect(store.redeem(replacement).daemonId).toBe(id);
  chmodSync(host.config, 0o644);
  expect(() => preflight(host, mode, [], check)).toThrow("owner-only");
  store.close();
});

test("Linux checks manager support before sudo and handles denied elevation", () => {
  const host = { ...home(), platform: "linux" };
  const run = vi.fn(() => false);
  expect(() => checkService(host, run)).toThrow("systemd");
  expect(run).toHaveBeenCalledTimes(1);
  run.mockReturnValueOnce(true);
  expect(() => checkService(host, run)).toThrow("sudo");
  expect(run).toHaveBeenLastCalledWith("/usr/bin/sudo", ["-v"]);
});

test("macOS checks only the account GUI domain and storage before redeeming a token", () => {
  const host = { ...home(), platform: "darwin" };
  const store = new Store(":memory:");
  const id = store.create("Mac");
  const token = store.issue(id);
  const flags = ["--url", "wss://example.test/gateway", "--token", token];
  const run = vi.fn(() => false);
  const check = () => checkService(host, run);
  const setup = () => preflight(host, "setup", flags, check);
  expect(preflight(host, "run", flags, check).token).toBe(token);
  expect(run).not.toHaveBeenCalled();
  expect(setup).toThrow(/macOS desktop.*run/);
  expect(existsSync(host.launchAgents)).toBe(false);
  run.mockReturnValue(true);
  expect(setup().token).toBe(token);
  chmodSync(host.launchAgents, 0o777);
  expect(setup).toThrow("LaunchAgents");
  expect(existsSync(host.config)).toBe(false);
  for (const args of run.mock.calls)
    expect(args).toEqual(["/bin/launchctl", ["print", "gui/" + host.uid]]);
  expect(store.redeem(token).daemonId).toBe(id);
  store.close();
});
