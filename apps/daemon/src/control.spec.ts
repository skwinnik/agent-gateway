import { rmSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import { control } from "./control";
import { account, lock } from "./local";
import type { Manager } from "./service";
import { inspect } from "./status";

vi.mock("node:fs", () => ({ rmSync: vi.fn() }));
vi.mock("./local", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./local")>()),
  storage: vi.fn(),
  lock: vi.fn(),
}));
vi.mock("./status");

const host = account({ uid: 501, username: "builder", homedir: "/Users/builder" }, "darwin");
const service = {
  installed: vi.fn(() => true),
  running: vi.fn(() => false),
  install: vi.fn(),
  remove: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
} satisfies Manager;
const check = vi.fn();
const unlock = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(lock).mockReturnValue(unlock);
});

test("macOS uninstall after logout removes only the service and its staged executable", async () => {
  const result = await control(host, "uninstall", service, check);
  expect(check).not.toHaveBeenCalled();
  expect(service.stop).not.toHaveBeenCalled();
  expect(service.remove).toHaveBeenCalledOnce();
  expect(vi.mocked(rmSync).mock.calls).toEqual([
    [host.entry, { force: true }],
    [host.releases, { recursive: true, force: true }],
  ]);
  expect(result).toContain(host.config);
  expect(result).toContain(host.log);
  expect(unlock).toHaveBeenCalledOnce();
});

test("Linux stop cancels a pending restart even when the unit is inactive", async () => {
  await control({ ...host, platform: "linux" }, "stop", service, check);
  expect(check).toHaveBeenCalledOnce();
  expect(service.stop).toHaveBeenCalledOnce();
  expect(service.start).not.toHaveBeenCalled();
});

test.each(["start", "restart"] as const)(
  "%s refuses to compete with a foreground daemon",
  async (action) => {
    vi.mocked(inspect).mockResolvedValue({
      pid: 123,
      daemonId: crypto.randomUUID(),
      mode: "run",
      state: "online",
    });
    await expect(control(host, action, service, check)).rejects.toThrow("foreground");
    expect(check).not.toHaveBeenCalled();
    expect(service.stop).not.toHaveBeenCalled();
    expect(service.start).not.toHaveBeenCalled();
    expect(unlock).toHaveBeenCalledOnce();
  },
);

test("status distinguishes a running service from an online daemon", async () => {
  const live = {
    pid: 123,
    daemonId: crypto.randomUUID(),
    mode: "service",
    state: "disconnected",
  } as const;
  vi.mocked(inspect).mockResolvedValue(live);
  service.running.mockReturnValue(true);
  const info = await control(host, "status", service, check);
  expect(JSON.parse(info)).toEqual({ service: "running", process: live });
  expect(lock).not.toHaveBeenCalled();
  expect(check).not.toHaveBeenCalled();
});
