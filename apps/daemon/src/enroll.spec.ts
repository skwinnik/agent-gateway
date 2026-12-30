import { beforeEach, expect, test, vi } from "vite-plus/test";
import { connect, exchange } from "./connection";
import { configure } from "./enroll";
import { account, writePrivate } from "./local";

vi.mock("./connection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./connection")>()),
  connect: vi.fn(),
  exchange: vi.fn(),
}));
vi.mock("./local", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./local")>()),
  writePrivate: vi.fn(),
}));

const host = account({ uid: 501, username: "builder", homedir: "/Users/builder" }, "darwin");
const { signal } = new AbortController();
const credentials = { daemonId: crypto.randomUUID(), key: "dk_" + "a".repeat(43) };
const connection = { url: "wss://example.test/ws", headers: ["X-Test: secret"] };
const saved = { ...connection, ...credentials };
const token = "st_" + "b".repeat(43);
const socket = { terminate: vi.fn() };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(connect, { partial: true }).mockResolvedValue(socket);
  vi.mocked(exchange).mockResolvedValue(credentials);
});

test("enrollment saves the key and connection settings without the setup token", async () => {
  await expect(configure(host, { ...connection, token }, signal)).resolves.toEqual(saved);
  expect(connect).toHaveBeenCalledWith(connection, signal, undefined);
  expect(exchange).toHaveBeenCalledWith(
    socket,
    expect.objectContaining({
      method: "daemon.enroll",
      params: { token },
    }),
  );
  expect(writePrivate).toHaveBeenCalledWith(host.config, JSON.stringify(saved) + "\n");
  expect(socket.terminate).toHaveBeenCalledOnce();
});

test("saved credentials are reused locally and only changed headers are written", async () => {
  await expect(configure(host, { ...connection, saved }, signal)).resolves.toEqual(saved);
  expect(writePrivate).not.toHaveBeenCalled();
  const headers = ["X-New: replacement"];
  const next = await configure(host, { ...connection, saved, headers }, signal);
  expect(next).toEqual({ ...saved, headers });
  expect(writePrivate).toHaveBeenCalledWith(host.config, JSON.stringify(next) + "\n");
  expect(connect).not.toHaveBeenCalled();
});

test("rotation pins the saved identity and refuses a different daemon ID", async () => {
  vi.mocked(exchange).mockResolvedValueOnce({ ...credentials, daemonId: crypto.randomUUID() });
  await expect(configure(host, { ...connection, token, saved }, signal)).rejects.toThrow(
    "mismatch",
  );
  expect(exchange).toHaveBeenCalledWith(
    socket,
    expect.objectContaining({
      params: { token, expectedDaemonId: saved.daemonId },
    }),
  );
  expect(writePrivate).not.toHaveBeenCalled();
  expect(socket.terminate).toHaveBeenCalledOnce();
});

test.each(["lost reply", "write failure"])(
  "%s requests a new command without replaying the token",
  async (failure) => {
    if (failure === "lost reply") vi.mocked(exchange).mockRejectedValueOnce(Error());
    else
      vi.mocked(writePrivate).mockImplementationOnce(() => {
        throw Error();
      });
    await expect(configure(host, { ...connection, token }, signal)).rejects.toThrow(
      "fresh command",
    );
    expect(exchange).toHaveBeenCalledOnce();
    expect(socket.terminate).toHaveBeenCalledOnce();
  },
);
