import { EventEmitter } from "node:events";
import { expect, test, vi } from "vite-plus/test";
import { account } from "./local";
import { inspect } from "./status";

const net = vi.hoisted(() => ({ createConnection: vi.fn() }));
vi.mock("node:net", () => net);

const host = account({ username: "builder", uid: 501, homedir: "/Users/builder" }, "darwin");
const live = { daemonId: crypto.randomUUID(), pid: 123, mode: "service", state: "online" };

function readStatus(...chunks: string[]) {
  const socket = Object.assign(new EventEmitter(), { setTimeout: vi.fn() });
  net.createConnection.mockReturnValueOnce(socket);
  const result = inspect(host);
  for (const chunk of chunks) socket.emit("data", chunk);
  socket.emit("end");
  socket.emit("close");
  return result;
}

test("status parses a report split across multiple chunks", async () => {
  const report = JSON.stringify(live);
  await expect(readStatus(report.slice(0, 10), report.slice(10))).resolves.toEqual(live);
  expect(net.createConnection).toHaveBeenCalledWith(host.socket);
});

test("incomplete or invalid status reports are ignored", async () => {
  for (const report of [
    "{",
    JSON.stringify({ ...live, pid: "123" }),
    JSON.stringify({ ...live, daemonId: "unknown" }),
  ]) {
    await expect(readStatus(report)).resolves.toBeUndefined();
  }
});
