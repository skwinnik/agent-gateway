import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:https";
import { join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { expect, test, onTestFinished, vi } from "vite-plus/test";
import { runDaemon } from "../../daemon/src/daemon-loop";
import { writePrivate } from "../../daemon/src/local";
import { testHost } from "../../daemon/src/runtimes/test-host";
import { attach, type SessionPeer } from "./endpoint";
import { Coordinator } from "./coordinator";
import { Store } from "./store";

async function pair() {
  const host = testHost(),
    TRACE = join(host.home, "log");
  const def = {
    command: process.execPath,
    args: [join(import.meta.dirname, "../../daemon/src/sessions/fixture.ts")],
    env: { TRACE },
  };
  writePrivate(host.runtimes, JSON.stringify({ runtimes: { local: def } }));
  const key = join(host.home, "key"),
    cert = join(host.home, "cert");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-subj",
      "/CN=localhost",
      "-days",
      "1",
    ],
    { stdio: "ignore" },
  );
  const ca = readFileSync(cert);
  const path = join(host.home, "db");
  let store = new Store(path);
  const { token, daemonId } = store.create("Work"),
    credentials = store.redeem(token);
  const agent = store.history.createAgent({
    daemonId,
    name: "A",
    runtimeId: "local",
    workspace: host.home,
  });
  const id = store.history.createConversation(agent.agentId).conversationId;
  let server = createServer({ cert: ca, key: readFileSync(key) });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const events: string[] = [];
  let dropAck = false,
    skip = false;
  let peer: SessionPeer;
  const wire = () => {
    const sessions: Coordinator = new Coordinator(store, (id) => !!endpoint.registration(id));
    const connect = sessions.connected.bind(sessions);
    sessions.connected = (p) => {
      peer = p;
      const send = p.send;
      p.send = (cmd) => {
        if (cmd.method === "sessions.start" || cmd.method === "sessions.prompt") {
          const row = store.turns.row(cmd.params.owner.turnId)!;
          events.push(cmd.method + " " + row.state);
          if (cmd.method === "sessions.start") send(cmd);
        }
        if (cmd.method === "sessions.ack" && dropAck) return true;
        return send(cmd);
      };
      connect(p);
    };
    const receive = sessions.receive.bind(sessions);
    sessions.receive = (p, msg) => {
      if (
        skip &&
        "method" in msg &&
        msg.method === "sessions.progress" &&
        msg.params.event.kind === "text"
      ) {
        skip = false;
        return;
      }
      receive(p, msg);
    };
    const endpoint = attach(server, "/ws", store, { sessions, heartbeat: 100 });
    return { sessions, endpoint };
  };
  let disconnect: () => void;
  server.on("secureConnection", (socket) => {
    disconnect = () => socket.destroy();
  });
  let link = wire();
  let paused = false;
  const controller = new AbortController();
  const daemon = runDaemon(
    { ...credentials, url: "wss://localhost:" + port + "/ws", headers: [] },
    "run",
    controller.signal,
    () => {},
    {
      host,
      ca,
      sleep: async () => {
        do {
          await new Promise((r) => setTimeout(r, 30));
        } while (paused && !controller.signal.aborted);
      },
    },
  );
  const shutdown = () => {
    link.sessions.close();
    link.endpoint.close();
    server.close();
    store.close();
  };
  onTestFinished(async () => {
    controller.abort();
    await daemon;
    shutdown();
  });
  const online = () =>
    expect.poll(() => link.sessions.availability(daemonId), { timeout: 4000 }).toBe("available");
  await online();
  return {
    id,
    agent,
    events,
    get store() {
      return store;
    },
    get sessions() {
      return link.sessions;
    },
    get peer() {
      return peer;
    },
    trace: () =>
      existsSync(TRACE)
        ? readFileSync(TRACE, "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line))
        : [],
    submit: (text: string) => link.sessions.submit(id, crypto.randomUUID(), text).turn,
    turn: () => store.turns.list(id).at(-1)!,
    messages: () => store.history.conversation(id).messages,
    skip: () => (skip = true),
    drop: () => (dropAck = true),
    check: () => link.endpoint.call(daemonId, "runtimes.check", { runtimeId: "local" }),
    interrupt: async () => {
      const previous = peer;
      disconnect();
      await expect.poll(() => peer !== previous).toBe(true);
      await online();
    },
    restart: async (ms: number) => {
      paused = true;
      shutdown();
      await new Promise((r) => setTimeout(r, ms));
      store = new Store(path);
      server = createServer({ cert: ca, key: readFileSync(key) });
      link = wire();
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      paused = false;
      dropAck = false;
      await online();
    },
  };
}
test("real WSS commits admission before duplicate starts, readiness before one prompt and repairs a gap", async () => {
  const p = await pair();
  p.skip();
  p.submit("stream");
  await expect.poll(() => p.turn().state).toBe("stopped");
  expect(p.events).toEqual(["sessions.start preparing", "sessions.prompt running"]);
  expect(p.trace().map((r) => r.method)).toEqual(["initialize", "session/new", "session/prompt"]);
  expect(p.messages().map((m) => m.text)).toEqual(["stream", "first part", "second", "third!"]);
  expect(p.messages().every((m) => !m.simulated)).toBe(true);
});
test("the gateway drains queued messages in order once per successful reply without a browser", async () => {
  const p = await pair();
  p.submit("first");
  const second = { requestId: crypto.randomUUID(), text: "second" };
  const third = { requestId: crypto.randomUUID(), text: "third" };
  p.sessions.enqueue(p.id, second);
  p.sessions.enqueue(p.id, second);
  p.sessions.enqueue(p.id, third);
  expect(p.store.turns.queue(p.id)).toEqual([second, third]);
  expect(p.messages().map((m) => m.text)).toEqual(["first"]);
  await expect.poll(() => p.store.turns.list(p.id).filter((t) => t.finishedAt).length).toBe(3);
  p.sessions.enqueue(p.id, second);
  expect(p.store.turns.queue(p.id)).toEqual([]);
  expect(
    p
      .messages()
      .filter((m) => m.role === "user")
      .map((m) => m.text),
  ).toEqual(["first", "second", "third"]);
  expect(p.trace().filter((r) => r.method === "session/prompt")).toHaveLength(3);
  const late = { requestId: crypto.randomUUID(), text: "after the reply" };
  p.sessions.enqueue(p.id, late);
  await expect.poll(() => p.turn().state).toBe("stopped");
  expect(p.turn().requestId).toBe(late.requestId);
});

test("lost ACK, completion offline and database restart replay only missing changes", async () => {
  const p = await pair();
  p.drop();
  p.submit("slow");
  await expect.poll(() => p.messages().at(-1)?.text).toBe("partial ");
  await p.restart(2000);
  await expect.poll(() => p.turn().state).toBe("stopped");
  expect(p.messages().map((m) => m.text)).toEqual(["slow", "partial complete"]);
  expect(p.trace().filter((r) => r.method === "session/prompt")).toHaveLength(1);
}, 10000);
test("permissions, concurrent runtime checks, Stop and revoked access", async () => {
  const p = await pair();
  const { turnId } = p.submit("allow");
  await expect.poll(() => p.turn().permissions.length).toBe(2);
  const [first, second] = p.turn().permissions;
  await expect(p.check()).resolves.toMatchObject({ runtimeId: "local" });
  expect(() =>
    p.sessions.decide(p.id, turnId, first.permissionId, second.options[0].optionId),
  ).toThrow();
  p.sessions.decide(p.id, turnId, second.permissionId, "no2");
  expect(() => p.sessions.decide(p.id, turnId, second.permissionId, "yes2")).toThrow();
  p.store.turns.cancel(p.id, turnId);
  await expect.poll(() => p.turn().stopReason).toBe("cancelled");
  p.submit("wait");
  await expect.poll(() => p.turn().state).toBe("running");
  p.store.revoke(p.agent.daemonId);
  expect(p.turn().state).toBe("outcome_unknown");
});
test("replacement instance receives no pending command and cannot deliver stale events", async () => {
  const p = await pair();
  p.submit("allow");
  await expect.poll(() => p.turn().permissions.length).toBe(2);
  const old = p.peer,
    send = vi.fn(() => true);
  p.sessions.disconnected(old);
  p.sessions.connected({ identity: { ...old.identity, instanceId: crypto.randomUUID() }, send });
  expect(send).not.toHaveBeenCalled();
  expect(p.turn()).toMatchObject({ state: "outcome_unknown", permissions: [] });
});
test("Stop during setup prevents prompt dispatch", async () => {
  const p = await pair();
  const turn = p.submit("wait");
  expect(p.store.turns.cancel(p.id, turn.turnId).state).toBe("cancelled_before_send");
  await p.check();
  expect(p.trace().some((r) => r.method === "session/prompt")).toBe(false);
});
test("process loss, decline and explicit continuation send only the confirmed pending message", async () => {
  const p = await pair();
  p.submit("exit");
  await expect.poll(() => p.turn().state).toBe("outcome_unknown");
  const decline = p.submit("decline");
  await expect.poll(() => p.turn().state).toBe("awaiting_context");
  p.store.turns.cancel(p.id, decline.turnId);
  const next = p.submit("fresh");
  await expect.poll(() => p.turn().state).toBe("awaiting_context");
  p.sessions.confirm(p.id, next.turnId);
  expect(() => p.sessions.confirm(p.id, next.turnId)).toThrow();
  await expect.poll(() => p.turn().state).toBe("stopped");
  expect(
    p
      .trace()
      .filter((r) => r.method === "session/prompt")
      .map((r) => r.params.prompt),
  ).toEqual([[{ type: "text", text: "exit" }], [{ type: "text", text: "fresh" }]]);
  expect(p.turn().freshContext).toBe(true);
  expect(p.messages().map((m) => m.text)).toEqual([
    "exit",
    "partial",
    "decline",
    "fresh",
    "Turn 1 — fresh",
  ]);
});
test("recovery deadline preserves committed text and never replays controls", () => {
  let now = Date.now();
  const db = new Store(":memory:", () => now);
  const { token, daemonId } = db.create("test");
  const identity = { ...db.authenticate(db.redeem(token)), instanceId: crypto.randomUUID() };
  const agent = db.history.createAgent({
    daemonId,
    name: "A",
    runtimeId: "work",
    workspace: "/app",
  });
  const { conversationId: id } = db.history.createConversation(agent.agentId);
  const sessions = new Coordinator(
    db,
    () => true,
    () => now,
  );
  const peer = { identity, send: vi.fn(() => true) };
  try {
    sessions.connected(peer);
    const { turn } = sessions.submit(id, crypto.randomUUID(), "one");
    const owner = db.turns.identity(db.turns.row(turn.turnId)!);
    db.turns.apply({
      owner,
      sequence: 1,
      event: { kind: "ready", session: { sessionId: "x", bindingId: crypto.randomUUID() } },
    });
    db.turns.apply({ owner, sequence: 2, event: { kind: "text", text: "saved" } });
    sessions.disconnected(peer);
    now += 60001;
    sessions.tick();
    expect(db.turns.list(id)[0].state).toBe("outcome_unknown");
    expect(db.history.conversation(id).messages[1].text).toBe("saved");
    sessions.connected(peer);
    expect(peer.send).toHaveBeenCalledOnce();
  } finally {
    sessions.close();
    db.close();
  }
});
test("interrupting WSS alone preserves the pending permission and never resends a claimed choice", async () => {
  const p = await pair();
  const { turnId } = p.submit("allow");
  await expect.poll(() => p.turn().permissions.length).toBe(2);
  const [first, second] = p.turn().permissions;
  p.sessions.decide(p.id, turnId, first.permissionId, "no1");
  await expect.poll(() => p.trace().filter((r) => r.id === "tool-1")).toHaveLength(1);
  await p.interrupt();
  await expect.poll(() => p.turn().reconnecting).toBe(false);
  expect(p.turn().permissions).toEqual([second]);
  p.sessions.decide(p.id, turnId, second.permissionId, "no2");
  await expect.poll(() => p.turn().stopReason).toBe("end_turn");
  expect(p.trace().filter((r) => r.method === "session/prompt")).toHaveLength(1);
  expect(p.trace().filter((r) => r.id === "tool-1")).toHaveLength(1);
});
import { setup as telegram } from "./telegram/fixture";
test.each(["lost", "replace", "complete", "legacy"])(
  "steering never repeats on %s",
  async (mode) => {
    const f = await telegram(),
      id = f.start();
    f.ready(id, true);
    if (mode === "legacy") f.peer.steering = false;
    const inputId = f.receive({ mention: true, text: "adjust" })!.requestId!;
    const owner = f.store.turns.identity(f.store.routes.active(id)!);
    if (mode === "lost") {
      f.sessions.disconnected(f.peer);
      f.sessions.connected(f.peer);
      const reply = {
        jsonrpc: "2.0",
        method: "sessions.progress",
        params: { owner, sequence: 2, event: { kind: "steered", inputId, outcome: "injected" } },
      } as const;
      f.sessions.receive(f.peer, reply);
      f.sessions.receive(f.peer, reply);
      expect(f.store.history.conversation(id).messageCount).toBe(2);
    } else if (mode === "replace") {
      f.sessions.disconnected(f.peer);
      f.sessions.connected({
        ...f.peer,
        identity: { ...f.peer.identity, instanceId: crypto.randomUUID() },
      });
      expect(f.store.routes.audit(id).inputs.at(-1)?.disposition).toBe("uncertain");
      expect(f.store.turns.queue(id)).toEqual([]);
    } else {
      f.progress(id, { kind: "stopped", reason: "end_turn" });
      expect(f.store.routes.active(id)?.requestId).toBe(inputId);
    }
    expect(f.send.mock.calls.filter(([cmd]) => cmd.method === "sessions.steer")).toHaveLength(
      mode === "legacy" ? 0 : 1,
    );
  },
);
