import { EventEmitter } from "node:events";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { startAgentAhp } from "./agent-ahp.ts";
import { object } from "./agent-state.ts";
class Socket extends EventEmitter {
  bufferedAmount = 0;
  sent: { at: number; value: unknown }[] = [];
  send(text: string, done: (error?: Error) => void): void {
    this.sent.push({ at: Date.now(), value: JSON.parse(text) });
    done();
  }
  pong(_data: Uint8Array, _mask: boolean, done: (error?: Error) => void): void {
    done();
  }
  close(): void {}
  terminate(): void {}
  reply(id: number, result: unknown): void {
    this.emit("message", Buffer.from(JSON.stringify({ jsonrpc: "2.0", id, result })), false);
  }
}
afterEach(() => vi.useRealTimers());
function setup() {
  vi.useFakeTimers();
  const socket = new Socket();
  const fail = vi.fn();
  const rpc = startAgentAhp({
    socket,
    current: () => true,
    fail,
    notification: () => {},
    capacity: () => {},
  });
  return { socket, rpc, fail };
}
test("paces sliding-second traffic with heartbeat reserve and preserves ordinary order", () => {
  const { socket, rpc, fail } = setup();
  for (let i = 0; i < 254; i++) rpc.notify("unsubscribe", { channel: `ahp-chat:/${i}` });
  expect(rpc.request("ping", { channel: "ahp-root://" }, () => {})).toBe(true);
  vi.advanceTimersByTime(4000);
  expect(fail).not.toHaveBeenCalled();
  expect(socket.sent).toHaveLength(255);
  for (let i = 1; i < socket.sent.length; i++)
    expect((socket.sent[i]?.at ?? 0) - (socket.sent[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(10);
  for (const row of socket.sent) {
    const window = socket.sent.filter((x) => x.at > row.at - 1000 && x.at <= row.at);
    expect(window.length).toBeLessThanOrEqual(90);
    expect(
      window.filter((x) => object(x.value) && x.value.method !== "ping").length,
    ).toBeLessThanOrEqual(80);
  }
  const ids = socket.sent
    .filter((x) => object(x.value) && x.value.method === "unsubscribe")
    .map((x) => (object(x.value) && object(x.value.params) ? x.value.params.channel : undefined));
  expect(ids).toEqual(Array.from({ length: 254 }, (_, i) => `ahp-chat:/${i}`));
  rpc.dispose();
  expect(vi.getTimerCount()).toBe(0);
});
test("reserves fourth outstanding request for heartbeat, rejects unsent and duplicate replies", () => {
  const { socket, rpc, fail } = setup();
  const done = vi.fn();
  for (let i = 0; i < 3; i++) expect(rpc.request("subscribe", {}, done)).toBe(true);
  expect(rpc.request("subscribe", {}, done)).toBe(false);
  expect(rpc.request("ping", {}, done)).toBe(true);
  socket.reply(3, {});
  expect(fail).toHaveBeenCalledWith("protocol");
  expect(done).not.toHaveBeenCalled();
  vi.advanceTimersByTime(50);
  socket.reply(1, {});
  expect(done).toHaveBeenCalledTimes(1);
  socket.reply(1, {});
  expect(done).toHaveBeenCalledTimes(1);
  rpc.dispose();
});
test("queue-inclusive deadlines and obsolete work settle without a stale send", () => {
  const { socket, rpc, fail } = setup();
  let valid = true;
  const done = vi.fn();
  rpc.notify("first", {});
  rpc.request("subscribe", {}, done, () => valid);
  valid = false;
  vi.advanceTimersByTime(10);
  expect(done).toHaveBeenCalledWith({ ok: false, code: -32800 });
  expect(socket.sent).toHaveLength(1);
  rpc.request("initialize", {}, done);
  vi.advanceTimersByTime(5000);
  expect(fail).toHaveBeenCalledWith("timeout");
  rpc.dispose();
  expect(vi.getTimerCount()).toBe(0);
});
test("bounds encoded queues and cancels all delayed output on dispose", () => {
  const { socket, rpc, fail } = setup();
  rpc.notify("first", {});
  for (let i = 0; i < 255; i++) rpc.notify("next", {});
  expect(fail).toHaveBeenCalledWith("protocol");
  rpc.dispose();
  vi.advanceTimersByTime(5000);
  expect(socket.sent).toHaveLength(1);
  const other = setup();
  other.socket.bufferedAmount = 4194304;
  other.rpc.notify("next", {});
  expect(other.fail).toHaveBeenCalledWith("protocol");
  other.rpc.dispose();
});

test("standard incoming requests accept negative integer IDs and reply without execution", () => {
  const { socket, rpc, fail } = setup();
  socket.emit(
    "message",
    Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        id: -1,
        method: "ping",
        params: { channel: "ahp-root://" },
      }),
    ),
    false,
  );
  expect(socket.sent[0]?.value).toEqual({ jsonrpc: "2.0", id: -1, result: null });
  expect(fail).not.toHaveBeenCalled();
  rpc.dispose();
});
