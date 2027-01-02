import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";
import { expect, test, vi } from "vite-plus/test";
import { Daemons } from "./daemons";
import { Coordinator } from "./coordinator";
import { debugStream, snapshots, conversationStreams } from "./events";
import { Store } from "./store";

test("two subscribers see one snapshot per delete, including the last pending record", ({
  onTestFinished,
}) => {
  const store = new Store(":memory:");
  const daemons = new Daemons(store, "wss://example.org", () => undefined);
  const streams = snapshots(daemons);
  onTestFinished(() => {
    streams.close();
    store.close();
  });
  const offline = store.create("Build");
  store.register(store.authenticate(store.redeem(offline.token)));
  const pending = store.create("Build");
  const agent = store.history.createAgent({
    daemonId: offline.daemonId,
    name: "A",
    runtimeId: "work",
    workspace: "/app",
  });
  const chat = store.history.createConversation(agent.agentId);
  const peers = [subscriber(streams), subscriber(streams)];
  const expected = [daemons.list()];
  peers[0].write.mockImplementationOnce(() => {
    expect(store.history.conversation(chat.conversationId).readOnlyReason).toBe("daemon_deleted");
    return true;
  });
  daemons.delete(offline.daemonId);
  expected.push({ daemons: [daemons.detail(pending.daemonId)] });
  expect(() => daemons.delete(offline.daemonId)).toThrow("identityMismatch");
  daemons.delete(pending.daemonId);
  expected.push({ daemons: [] });
  for (const peer of peers) {
    expect(peer.write.mock.calls).toEqual(
      expected.map((list) => [`event: daemons\ndata: ${JSON.stringify(list)}\n\n`]),
    );
  }
});

function subscriber(streams: ReturnType<typeof snapshots>) {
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
  const slow = subscriber(streams);
  const fast = subscriber(streams);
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
  const last = subscriber(streams);
  streams.close();
  expect(last.end).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
test("conversation subscriptions register before the first write and drop slow observers", () => {
  const store = new Store(":memory:");
  const host = store.create("Work");
  const agent = store.history.createAgent({
    daemonId: host.daemonId,
    name: "A",
    runtimeId: "work",
    workspace: "/app",
  });
  const { conversationId: id } = store.history.createConversation(agent.agentId);
  const sessions = new Coordinator(store, () => false);
  const streams = conversationStreams(store, sessions);
  const sub = () =>
    Object.assign(new EventEmitter(), {
      writeHead: vi.fn(),
      write: vi.fn(),
      end: vi.fn(),
      destroy: vi.fn(),
      writableNeedDrain: false,
    });
  const slow = sub(),
    fast = sub();
  slow.write.mockImplementationOnce(() => store.history.send(id, "concurrent", () => "demo"));
  streams.subscribe(id, slow as unknown as ServerResponse);
  expect(slow.write).toHaveBeenCalledTimes(2);
  streams.subscribe(id, fast as unknown as ServerResponse);
  slow.writableNeedDrain = true;
  store.history.send(id, "next", () => "demo");
  expect(slow.destroy).toHaveBeenCalledOnce();
  expect(fast.write).toHaveBeenCalledTimes(2);
  streams.close();
  expect(fast.end).toHaveBeenCalledOnce();
  sessions.close();
  store.close();
});

test("Debug releases a stalled subscriber independently of the healthy reader", () => {
  vi.useFakeTimers();
  const db = new Store(":memory:"),
    daemonId = db.create("host").daemonId;
  const sessions = new Coordinator(db, () => true);
  try {
    const agent = db.history.createAgent({
      daemonId,
      runtimeId: "local",
      workspace: "/app",
      name: "Fixture",
    });
    const id = db.history.createConversation(agent.agentId).conversationId;
    const peer = {
      identity: { daemonId, generation: 1, instanceId: crypto.randomUUID() },
      send: () => true,
      debug: (command: import("@agent-gateway/protocol").DebugControl): boolean => {
        if (command.method === "debug.subscribe")
          sessions.debugFrame(peer, { ...command, method: "debug.ready" });
        return true;
      },
    };
    sessions.connected(peer);
    const reader = (healthy: boolean) => {
      const response = Object.assign(new EventEmitter(), {
        writeHead: vi.fn(),
        write: vi.fn(() => healthy),
        writableLength: 0,
        destroy: vi.fn(() => response.emit("close")),
        end: () => response.emit("close"),
      });
      debugStream(sessions, id, response as unknown as ServerResponse);
      return response;
    };
    const slow = reader(false),
      fast = reader(true);
    vi.advanceTimersByTime(5100);
    expect(slow.destroy).toHaveBeenCalledOnce();
    sessions.submit(id, crypto.randomUUID(), "live");
    expect(JSON.stringify(fast.write.mock.calls)).toContain("sessions.start");
    expect(JSON.stringify(slow.write.mock.calls)).not.toContain("sessions.start");
  } finally {
    sessions.close();
    db.close();
    vi.useRealTimers();
  }
});
