import { beforeEach, expect, test, vi } from "vite-plus/test";
import { configure } from "./enroll";
import { launch } from "./launch";
import { account, lock, readConfig } from "./local";
import { runDaemon } from "./daemon-loop";
import { publish } from "./status";

vi.mock("./local", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./local")>()),
  storage: vi.fn(),
  lock: vi.fn(),
  readConfig: vi.fn(),
}));
vi.mock("./enroll");
vi.mock("./daemon-loop");
vi.mock("./status");
vi.mock("./runtimes/socket", () => ({ publishRuntimes: vi.fn() }));

const host = account({ username: "builder", uid: 501, homedir: "/Users/builder" }, "darwin");
const { signal } = new AbortController();
const installation = crypto.randomUUID();
const release = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(lock).mockReturnValue(release);
});

test("a service with no saved credentials releases its lock without enrolling", async () => {
  await expect(launch(host, {}, signal, installation)).rejects.toThrow("Run setup");
  expect(configure).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});

test("a daemon loop failure closes status and releases the service lock", async () => {
  const config = {
    url: "wss://example.test",
    headers: [],
    daemonId: crypto.randomUUID(),
    key: "dk_" + "a".repeat(43),
  };
  const live = { report: vi.fn(), close: vi.fn() };
  vi.mocked(readConfig).mockReturnValue(config);
  vi.mocked(publish).mockResolvedValue(live);
  vi.mocked(runDaemon).mockRejectedValue(Error("daemon loop failed"));
  await expect(launch(host, {}, signal, installation)).rejects.toThrow("daemon loop failed");
  expect(lock).toHaveBeenCalledWith(host, "daemon");
  expect(readConfig).toHaveBeenCalledExactlyOnceWith(host);
  expect(configure).not.toHaveBeenCalled();
  expect(runDaemon).toHaveBeenCalledExactlyOnceWith(config, "service", signal, live.report, {
    ca: undefined,
    host,
  });
  expect(publish).toHaveBeenCalledWith(
    host,
    { mode: "service", daemonId: config.daemonId, state: "connecting" },
    installation,
  );
  expect(live.close).toHaveBeenCalledBefore(release);
  expect(release).toHaveBeenCalledOnce();
});

test("a foreground launch releases the command lock when another daemon is running", async () => {
  vi.mocked(lock)
    .mockReturnValueOnce(release)
    .mockImplementationOnce(() => {
      throw Error("already running");
    });
  await expect(launch(host, {}, signal)).rejects.toThrow("already running");
  expect(configure).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});
