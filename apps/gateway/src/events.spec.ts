import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { expect, test, vi } from "vite-plus/test";
import { Daemons } from "./daemons";
import { snapshots } from "./events";
import { Store } from "./store";

test("slow consumers are dropped independently and shutdown clears keepalives", ({
  onTestFinished,
}) => {
  vi.useFakeTimers();
  const store = new Store(":memory:");
  onTestFinished(() => {
    store.close();
    vi.useRealTimers();
  });
  const daemons = new Daemons(store, "wss://example.org", () => undefined);
  const streams = snapshots(daemons);
  function subscriber() {
    const peer = Object.assign(new EventEmitter(), {
      writeHead: vi.fn(),
      write: vi.fn(),
      destroy: vi.fn(),
      end: vi.fn(),
      writableNeedDrain: false,
    });
    streams.subscribe(peer as unknown as ServerResponse);
    return peer;
  }
  const slow = subscriber();
  const fast = subscriber();
  slow.writableNeedDrain = true;
  const list = vi.spyOn(daemons, "list");
  daemons.create({ name: "Build", mode: "run" });
  expect(list).toHaveBeenCalledOnce();
  expect(slow.destroy).toHaveBeenCalledOnce();
  expect(fast.write).toHaveBeenCalledTimes(2);
  slow.emit("close");
  vi.advanceTimersByTime(15_000);
  expect(fast.write).toHaveBeenLastCalledWith(": keepalive\n\n");
  fast.emit("close");
  expect(vi.getTimerCount()).toBe(0);
  const last = subscriber();
  streams.close();
  expect(last.end).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
