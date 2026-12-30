import { beforeEach, expect, test, vi } from "vite-plus/test";
import { account, preflight, privatePath, writePrivate } from "./local";

const fs = vi.hoisted(() => ({
  lstatSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  renameSync: vi.fn(),
  rmSync: vi.fn(),
  accessSync: vi.fn(),
  mkdirSync: vi.fn(),
  constants: { W_OK: 2, X_OK: 1 },
}));
vi.mock("node:fs", () => fs);

const user = { uid: 501, username: "builder", homedir: "/Users/builder" };
const host = account(user, "darwin");
const file = { uid: user.uid, mode: 0o600, nlink: 1, isFile: () => true };
const url = "wss://example.test/gateway";
const token = "st_" + "a".repeat(43);
const args = ["--url", url, "--token", token];

beforeEach(() => {
  vi.resetAllMocks();
});

test("rejects unsupported platforms and unsafe service accounts", () => {
  expect(() => account(user, "win32")).toThrow("macOS or Linux");
  for (const invalid of [
    { uid: 0 },
    { homedir: "/" },
    { homedir: "relative" },
    { username: "-root" },
  ])
    expect(() => account({ ...user, ...invalid }, "linux")).toThrow("non-root");
});

test("private files must belong to the user and have a single link", () => {
  for (const invalid of [{ uid: 0 }, { mode: 0o644 }, { nlink: 2 }, { isFile: () => false }]) {
    fs.lstatSync.mockReturnValueOnce({ ...file, ...invalid });
    expect(() => privatePath(host, host.config)).toThrow("owner-only");
  }
});

test("private writes clean up the temporary file if replacement fails", () => {
  fs.renameSync.mockImplementationOnce(() => {
    throw Error("denied");
  });
  expect(() => writePrivate(host.config, "data")).toThrow("denied");
  const [temp, data, options] = fs.writeFileSync.mock.calls[0];
  expect(temp).not.toBe(host.config);
  expect(data).toBe("data");
  expect(options).toEqual({ flag: "wx", mode: 0o600, flush: true });
  expect(fs.renameSync).toHaveBeenCalledWith(temp, host.config);
  expect(fs.rmSync).toHaveBeenCalledWith(temp, { force: true });
});

test.each(["run", "setup"] as const)(
  "%s rejects invalid launch arguments before checking services",
  (mode) => {
    const check = vi.fn();
    for (const flags of [
      [],
      ["--token", token],
      ["--url", url],
      ["--url", url, "--token", "invalid"],
      [...args, "--token", token],
      [...args, "--header", "Host: hidden"],
      [...args, "--invalid", "hidden"],
    ])
      expect(() => preflight(host, mode, flags, check)).toThrow();
    expect(check).not.toHaveBeenCalled();
  },
);

test("foreground mode accepts multiple headers without requiring a desktop session", () => {
  const check = vi.fn();
  const headers = ["Authorization: Bearer secret", "X-Access: value"];
  const flags = headers.flatMap((header) => ["--header", header]);
  expect(preflight(host, "run", [...args, ...flags], check)).toMatchObject({ url, token, headers });
  expect(check).not.toHaveBeenCalled();
  expect(fs.mkdirSync).not.toHaveBeenCalled();
});

test("preflight preserves saved headers and rejects a different gateway", () => {
  const saved = {
    url,
    headers: ["X-Test: secret"],
    daemonId: crypto.randomUUID(),
    key: "dk_" + "b".repeat(43),
  };
  fs.lstatSync.mockReturnValue(file);
  fs.readFileSync.mockReturnValue(JSON.stringify(saved));
  const launch = preflight(host, "run", [], vi.fn());
  expect(launch.saved).toEqual(saved);
  expect(launch.headers).toBe(launch.saved?.headers);
  expect(() =>
    preflight(host, "run", ["--url", "wss://other.test", "--token", token], vi.fn()),
  ).toThrow("differs");
});

test("macOS setup rejects a shared or foreign LaunchAgents directory", () => {
  const check = vi.fn();
  for (const info of [
    { uid: 501, mode: 0o777 },
    { uid: 502, mode: 0o700 },
  ]) {
    fs.lstatSync.mockImplementation((path) =>
      path === host.launchAgents ? { ...info, isDirectory: () => true } : undefined,
    );
    expect(() => preflight(host, "setup", args, check)).toThrow("LaunchAgents");
  }
  expect(check).toHaveBeenCalledTimes(2);
  expect(fs.writeFileSync).not.toHaveBeenCalled();
});
