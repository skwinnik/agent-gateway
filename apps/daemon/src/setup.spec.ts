import { beforeEach, expect, test, vi } from "vite-plus/test";
import { configure } from "./enroll";
import { account, lock, preflight } from "./local";
import type { Manager } from "./service";
import { setup } from "./setup";
import { stage, currentDistribution } from "./stage";
import { inspect } from "./status";

vi.mock("./local", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./local")>()),
  storage: vi.fn(),
  lock: vi.fn(),
  preflight: vi.fn(),
}));
vi.mock("./enroll");
vi.mock("./stage");
vi.mock("./status");
vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn() }));

const host = account({ uid: 501, username: "builder", homedir: "/Users/builder" }, "darwin");
const daemonId = crypto.randomUUID();
const saved = { daemonId, key: "dk_" + "a".repeat(43), headers: [], url: "wss://example.test/ws" };
const online = { pid: 123, daemonId, mode: "service", state: "online" } as const;
const service = {
  installed: vi.fn(() => false),
  running: vi.fn(() => false),
  install: vi.fn<Manager["install"]>(),
  remove: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
} satisfies Manager;
const unlock = vi.fn();
const release = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(lock).mockReturnValueOnce(unlock).mockReturnValueOnce(release);
  vi.mocked(preflight).mockReturnValue({ url: saved.url, headers: saved.headers, saved });
  vi.mocked(configure).mockResolvedValue(saved);
});

function install() {
  return setup(host, {}, "/bin/daemon.mjs", new AbortController().signal, {
    service,
    check: vi.fn(),
  });
}

test("a foreground process blocks setup before enrollment", async () => {
  vi.mocked(inspect).mockResolvedValueOnce({ ...online, mode: "run" });
  await expect(install()).rejects.toThrow("foreground");
  expect(configure).not.toHaveBeenCalled();
  expect(service.install).not.toHaveBeenCalled();
  expect(unlock).toHaveBeenCalledOnce();
});

test("an unchanged online service needs no reinstallation", async () => {
  vi.mocked(inspect).mockResolvedValueOnce(online);
  vi.mocked(currentDistribution).mockReturnValueOnce(true);
  service.installed.mockReturnValue(true);
  service.running.mockReturnValue(true);
  await expect(install()).resolves.toBe(daemonId);
  expect(configure).not.toHaveBeenCalled();
  expect(stage).not.toHaveBeenCalled();
  expect(service.start).not.toHaveBeenCalled();
});

test("setup ignores online reports from the previous installation", async () => {
  vi.mocked(inspect)
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ ...online, installation: "previous" })
    .mockImplementationOnce(async () => ({
      ...online,
      installation: service.install.mock.calls[0][0],
    }))
    .mockRejectedValue(Error("Unexpected extra status check"));
  service.running.mockReturnValueOnce(false).mockReturnValue(true);
  await expect(install()).resolves.toBe(daemonId);
  expect(inspect).toHaveBeenCalledTimes(3);
  expect(release).toHaveBeenCalledBefore(service.start);
  expect(unlock).toHaveBeenCalledOnce();
});

test("a failed installation releases both locks and recommends retrying without a token", async () => {
  service.install.mockImplementationOnce(() => {
    throw Error("denied");
  });
  await expect(install()).rejects.toThrow("without a token");
  expect(service.start).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
  expect(unlock).toHaveBeenCalledOnce();
});
test("an online installation upgrades when its distribution differs", async () => {
  service.installed.mockReturnValue(true);
  service.running.mockReturnValue(true);
  vi.mocked(inspect)
    .mockResolvedValueOnce({ ...online, installation: crypto.randomUUID() })
    .mockImplementationOnce(async () => ({
      ...online,
      installation: service.install.mock.calls[0][0],
    }));
  await expect(install()).resolves.toBe(daemonId);
  expect(stage).toHaveBeenCalledBefore(service.stop);
  expect(service.start).toHaveBeenCalledOnce();
});
test("failed staging leaves the previous online service alone", async () => {
  service.installed.mockReturnValue(true);
  service.running.mockReturnValue(true);
  vi.mocked(inspect).mockResolvedValueOnce(online);
  vi.mocked(stage).mockImplementationOnce(() => {
    throw Error("disk");
  });
  await expect(install()).rejects.toThrow("without a token");
  expect(service.stop).not.toHaveBeenCalled();
  expect(service.install).not.toHaveBeenCalled();
});
