import { execFileSync } from "node:child_process";
import WebSocket from "ws";
import { readTool, fixture as mcpFixture } from "./mcp/fixture";
import { once } from "node:events";
import { createServer as modelServer } from "node:http";
import { createServer } from "node:https";
import { join } from "node:path";
import { existsSync, readFileSync, readdirSync, renameSync, unlinkSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { expect, test, onTestFinished, vi } from "vite-plus/test";
import { runDaemon } from "../../daemon/src/daemon-loop";
import { writePrivate } from "../../daemon/src/local";
import { testHost } from "../../daemon/src/runtimes/test-host";
import { attach, type SessionPeer } from "./endpoint";
import { Coordinator } from "./coordinator";
import { management } from "./management";
import { Daemons } from "./daemons";
import { debugEvent, type DebugEvent } from "./debug-contract";
import { Store } from "./store";
import { TelegramApi } from "./telegram/api";
import { defaults } from "./telegram/policy";
import { normalize } from "./telegram/normalize";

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
  const connectDaemon = (host: ReturnType<typeof testHost>, identity: typeof credentials) =>
    runDaemon(
      { ...identity, url: "wss://localhost:" + port + "/ws", headers: [] },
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
  const daemons = [connectDaemon(host, credentials)];
  const shutdown = () => {
    link.sessions.close();
    link.endpoint.close();
    server.close();
    store.close();
  };
  onTestFinished(async () => {
    controller.abort();
    await Promise.all(daemons);
    shutdown();
  });
  const online = () =>
    expect.poll(() => link.sessions.availability(daemonId), { timeout: 4000 }).toBe("available");
  await online();
  return {
    id,
    host,
    async addDaemon() {
      const other = testHost();
      const { daemonId, token } = store.create("Other");
      daemons.push(connectDaemon(other, store.redeem(token)));
      await expect
        .poll(() => link.sessions.availability(daemonId), { timeout: 4000 })
        .toBe("available");
      return { daemonId, host: other };
    },
    agent,
    events,
    get store() {
      return store;
    },
    get sessions() {
      return link.sessions;
    },
    get endpoint() {
      return link.endpoint;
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
    listModels: (providerId: string, keyId: string) =>
      link.endpoint.listModels(daemonId, () => store.providers.lookup(providerId, keyId)),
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

test("legacy Web peers accept host paths but reject Scratch before admission", () => {
  const db = new Store(":memory:");
  const { daemonId, token } = db.create("Host");
  const identity = { ...db.authenticate(db.redeem(token)), instanceId: crypto.randomUUID() };
  const send = vi.fn<SessionPeer["send"]>(() => true);
  const sessions = new Coordinator(db, () => true);
  onTestFinished(() => {
    sessions.close();
    db.close();
  });
  sessions.connected({ identity, send, assistants: false, steering: true });
  const chat = (workspace: string) => {
    const agent = db.history.createAgent({ daemonId, name: "Work", runtimeId: "work", workspace });
    return db.history.createConversation(agent.agentId).conversationId;
  };
  const id = chat("scratch");
  const requestId = crypto.randomUUID();
  expect(() => sessions.submit(id, requestId, "Hello")).toThrow(
    expect.objectContaining({ code: "unsupported_daemon" }),
  );
  expect(() => sessions.enqueue(id, { requestId, text: "Hello" })).toThrow();
  expect(db.history.conversation(id).messages).toEqual([]);
  expect(db.turns.queue(id)).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  sessions.submit(chat("/srv/app"), crypto.randomUUID(), "Hello");
  expect(send.mock.calls[0][0]).toMatchObject({
    method: "sessions.start",
    params: { workspace: "/srv/app" },
  });
});

test("assistant admission fences older peers and credentials never enter replay or turn views", () => {
  const db = new Store(":memory:");
  const { daemonId, token } = db.create("Host");
  const identity = { ...db.authenticate(db.redeem(token)), instanceId: crypto.randomUUID() };
  const send = vi.fn<SessionPeer["send"]>(() => true);
  const peer = { identity, send, assistants: false, steering: true };
  const sessions = new Coordinator(db, () => true);
  onTestFinished(() => {
    sessions.close();
    db.close();
  });
  sessions.connected(peer);
  const { providerId } = db.providers.create({
    name: "Test",
    baseUrl: "https://example.test",
    auth: { mode: "bearer" },
  });
  const { keyId } = db.providers.createKey(providerId, { name: "Work", secret: "key-sentinel" });
  const modelSelection = { providerId, keyId, model: "test" };
  const instructions = { mode: "append" as const, text: "chat-snapshot" };
  const agent = db.history.createAgent({
    daemonId,
    runtimeId: "builtin:pi",
    modelSelection,
    name: "Pi",
    instructions,
  });
  const id = db.history.createConversation(agent.agentId).conversationId;
  const requestId = crypto.randomUUID();
  const submit = () => sessions.submit(id, requestId, "Hello");
  expect(submit).toThrow(expect.objectContaining({ code: "unsupported_daemon" }));
  expect(() => sessions.enqueue(id, { requestId, text: "Hello" })).toThrow();
  expect(db.history.conversation(id).messages).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  peer.assistants = true;
  const resolve = vi.spyOn(db.providers, "resolve").mockImplementationOnce(() => {
    throw Error("missing provider key");
  });
  expect(submit).toThrow("missing provider key");
  expect(db.history.conversation(id).messages).toEqual([]);
  resolve.mockRestore();
  db.history.editAgent(agent, { instructions: null });
  const { turn } = submit();
  expect(submit().created).toBe(false);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0][0]).toMatchObject({
    method: "sessions.start",
    params: { workspace: "scratch", instructions, pi: { key: "key-sentinel" } },
  });
  const row = db.turns.row(turn.turnId)!;
  expect(JSON.stringify([row, db.turns.start(row), db.history.conversation(id)])).not.toMatch(
    /sentinel|chat-snapshot/,
  );
  sessions.disconnected(peer);
  sessions.connected(peer);
  expect(send.mock.calls[1][0].method).toBe("sessions.reconcile");
  expect(JSON.stringify(send.mock.calls.slice(1))).not.toMatch(/sentinel|chat-snapshot/);
  sessions.disconnected(peer);
  sessions.connected({ ...peer, identity: { ...identity, instanceId: crypto.randomUUID() } });
  expect(db.turns.row(turn.turnId)?.finishedAt).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(2);
});
test("rejects oversized encoded assistant frames without saving the Web message", () => {
  const db = new Store(":memory:");
  const { daemonId, token } = db.create("Host");
  const identity = { ...db.authenticate(db.redeem(token)), instanceId: crypto.randomUUID() };
  const sessions = new Coordinator(db, () => true);
  onTestFinished(() => {
    sessions.close();
    db.close();
  });
  sessions.connected({ identity, assistants: true, send: () => true });
  const { providerId } = db.providers.create({
    name: "Test",
    baseUrl: "https://example.test",
    auth: { mode: "none" },
    headers: Array.from({ length: 6 }, (_, i) => ({ name: "X-" + i, value: "a".repeat(4096) })),
  });
  const text = "x" + "\u0001".repeat(16383);
  const agent = db.history.createAgent({
    daemonId,
    runtimeId: "builtin:pi",
    modelSelection: { providerId, keyId: null, model: "test" },
    name: "Pi",
    workspace: "/" + "界".repeat(16000),
    instructions: { mode: "append", text },
  });
  const id = db.history.createConversation(agent.agentId).conversationId;
  expect(() => sessions.submit(id, crypto.randomUUID(), text)).toThrow(
    expect.objectContaining({ code: "invalid_request" }),
  );
  expect(db.history.conversation(id).messages).toEqual([]);
});

async function localModel(list?: (auth?: string) => string[] | undefined) {
  const requests: {
    auth?: string;
    proxy?: string | string[];
    model: string;
    tools?: { function: { name: string } }[];
    messages: { role: string; content: string }[];
  }[] = [];
  const server = modelServer(async (req, res) => {
    if (req.url === "/v1/models" && req.method === "GET") {
      const ids = list?.(req.headers.authorization);
      if (!ids) return res.writeHead(404).end();
      return res.end(JSON.stringify({ data: ids.map((id) => ({ id })) }));
    }
    let raw = "";
    for await (const part of req) raw += part;
    const { model, messages, tools } = JSON.parse(raw);
    if (model !== "tools") expect(tools).toBeUndefined();
    requests.push({
      tools,
      auth: req.headers.authorization,
      proxy: req.headers["x-proxy"],
      model,
      messages,
    });
    res.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (content: string, reason: string | null) =>
      "data: " +
      JSON.stringify({
        id: "test",
        object: "chat.completion.chunk",
        model,
        choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: reason }],
      }) +
      "\n\n";
    if (model === "tools" && messages.at(-1)?.content === "mcp" && tools?.length) {
      const delta = {
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: "call_" + requests.length,
            type: "function",
            function: { name: tools[0].function.name, arguments: '{"id":"value"}' },
          },
        ],
      };
      res.end(
        "data: " +
          JSON.stringify({
            id: "test",
            object: "chat.completion.chunk",
            model,
            choices: [{ index: 0, delta, finish_reason: "tool_calls" }],
          }) +
          "\n\ndata: [DONE]\n\n",
      );
      return;
    }
    res.write(chunk("Hello", null));
    if (messages.at(-1).content === "hold") return;
    res.end(chunk(" there", "stop") + "data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const baseUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/v1";
  return { baseUrl, requests };
}

test("real WSS lists models by key and keeps the same Pi chat after listed and manual edits", async () => {
  const p = await pair();
  const { history, providers, turns } = p.store;
  let enabled = true;
  const { baseUrl, requests } = await localModel((auth) => {
    if (!enabled) return;
    if (auth === "Bearer work-key") return ["team/chat"];
    if (auth === "Bearer private-key") return ["personal/chat"];
  });
  const { providerId } = providers.create({ name: "Studio", baseUrl, auth: { mode: "bearer" } });
  const work = providers.createKey(providerId, { name: "Work", secret: "work-key" });
  const personal = providers.createKey(providerId, { name: "Personal", secret: "private-key" });
  async function select(keyId: string) {
    const reply = await p.listModels(providerId, keyId);
    if ("error" in reply) throw Error(reply.error.data);
    expect(reply.result.models).toHaveLength(1);
    return { providerId, keyId, model: reply.result.models[0] };
  }
  let agent = history.createAgent({
    name: "Assistant",
    daemonId: p.agent.daemonId,
    runtimeId: "builtin:pi",
    workspace: "scratch",
    modelSelection: await select(work.keyId),
  });
  expect(requests).toEqual([]);
  expect(p.events).toEqual([]);
  const { conversationId } = history.createConversation(agent.agentId);
  async function send(text: string) {
    p.sessions.submit(conversationId, crypto.randomUUID(), text);
    await expect
      .poll(() => turns.list(conversationId).at(-1)?.state, { timeout: 10000 })
      .toBe("stopped");
  }
  await send("first");
  agent = history.editAgent(agent, { modelSelection: await select(personal.keyId) });
  await send("second");
  enabled = false;
  await expect(p.listModels(providerId, work.keyId)).resolves.toMatchObject({
    error: { data: "provider_models_unavailable" },
  });
  const edited = history.editAgent(agent, {
    modelSelection: { providerId, keyId: work.keyId, model: "custom/manual" },
  });
  expect(edited).toMatchObject({ environmentRevision: 1, writableChatCount: 1 });
  await send("third");
  expect(requests.map((r) => [r.auth, r.model])).toEqual([
    ["Bearer work-key", "team/chat"],
    ["Bearer private-key", "personal/chat"],
    ["Bearer work-key", "custom/manual"],
  ]);
  expect(JSON.stringify(requests.at(-1)?.messages)).toContain("first");
}, 30000);

test("two connected daemons isolate Web and Telegram sessions in both workspace modes", async () => {
  const p = await pair();
  const second = await p.addDaemon();
  vi.stubEnv("TMPDIR", p.host.home);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const { baseUrl, requests } = await localModel();
  const { bots, providers, history, routes, turns } = p.store;
  const { providerId } = providers.create({ name: "Local", baseUrl, auth: { mode: "none" } });
  bots.api = new TelegramApi(async () =>
    Response.json({ ok: true, result: { is_bot: true, id: 1, username: "test_bot" } }),
  );
  const { botId } = await bots.create("1:token");
  const sessions = new Set<string>();
  for (const builtin of [false, true]) {
    const { daemonId, host } = builtin ? second : { daemonId: p.agent.daemonId, host: p.host };
    for (const workspace of ["scratch", host.home]) {
      const user = 10 + sessions.size;
      const agent = history.createAgent({
        daemonId,
        name: "Agent " + user,
        workspace,
        ...(builtin
          ? { runtimeId: "builtin:pi", modelSelection: { providerId, keyId: null, model: "test" } }
          : { runtimeId: "local" }),
      });
      const { agentId } = agent;
      bots.connect(agentId, botId, bots.get(botId).revision);
      bots.update(agentId, botId, {
        revision: bots.get(botId).revision,
        enabled: true,
        settings: { ...defaults(), private: { enabled: true, users: [String(user)] } },
      });
      const message = normalize(
        {
          message_id: 1,
          from: { id: user, is_bot: false },
          chat: { id: user, type: "private" },
          date: Math.floor(Date.now() / 1000),
          text: "telegram " + user,
        },
        bots.get(botId).identity,
      )!;
      const telegram = routes.receive(botId, message, p.sessions)!.conversationId!;
      const web = history.createConversation(agentId).conversationId;
      p.sessions.submit(web, crypto.randomUUID(), "web " + user);
      for (const id of [telegram, web]) {
        await expect.poll(() => turns.list(id).at(-1)?.state, { timeout: 10000 }).toBe("stopped");
        expect(history.conversation(id)).toMatchObject({
          source: id === web ? "web" : "telegram",
          snapshot: { daemonId, workspace },
          messageCount: 2,
        });
        const row = bots.db
          .prepare(
            "SELECT sessionId FROM agentSessions WHERE conversationId=? AND retiredAt IS NULL",
          )
          .get(id)!;
        sessions.add(String(row.sessionId));
      }
    }
    const dirs = readdirSync(host.dir)
      .filter((file) => file.startsWith("scratch-"))
      .map((file) => JSON.parse(readFileSync(join(host.dir, file), "utf8")).cwd);
    expect(dirs).toHaveLength(2);
    expect(new Set(dirs).size).toBe(2);
  }
  expect(sessions.size).toBe(8);
  expect(requests).toHaveLength(4);
  expect(requests.every((r) => r.messages.filter((m) => m.role === "user").length === 1)).toBe(
    true,
  );
  expect(p.trace().filter((r) => r.method === "session/new")).toHaveLength(4);
}, 30000);

test("real WSS isolates two Pi keys and an external agent through eviction, rotation, fresh setup and stop", async () => {
  const p = await pair(),
    { history, providers, turns } = p.store;
  vi.stubEnv("TMPDIR", p.host.home);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const { baseUrl, requests } = await localModel();
  const { providerId } = providers.create({
    name: "Test",
    baseUrl,
    auth: { mode: "bearer" },
    headers: [{ name: "X-Proxy", value: "proxy-sentinel" }],
  });
  const make = (name: string) => {
    const { keyId } = providers.createKey(providerId, { name, secret: name + "-sentinel" });
    const agent = history.createAgent({
      daemonId: p.agent.daemonId,
      name,
      workspace: name === "A" ? "scratch" : p.host.home,
      runtimeId: "builtin:pi",
      modelSelection: { providerId, keyId, model: "original" },
      instructions: { mode: "replace", text: "Policy " + name },
    });
    return { agent, keyId, id: history.createConversation(agent.agentId).conversationId };
  };
  const a = make("A"),
    b = make("B");
  const send = (id: string, text: string) =>
    p.sessions.submit(id, crypto.randomUUID(), text).turn.turnId;
  const wait = async (id: string, state = "stopped") =>
    expect.poll(() => turns.list(id).at(-1)?.state, { timeout: 10000 }).toBe(state);
  const run = async (id: string, text: string) => {
    send(id, text);
    await wait(id);
  };
  const scratch = () =>
    readdirSync(p.host.home).filter((file) => file.startsWith("agent-gateway-"));
  await run(a.id, "one");
  const before = scratch();
  expect(before).toHaveLength(1);
  await run(b.id, "two");
  expect(requests.map((r) => [r.auth, r.messages[0].content])).toEqual([
    ["Bearer A-sentinel", "Policy A"],
    ["Bearer B-sentinel", "Policy B"],
  ]);
  for (let i = 0; i < 4; i++)
    await run(history.createConversation(p.agent.agentId).conversationId, "external");
  expect(JSON.stringify(p.trace())).not.toMatch(/sentinel|Policy/);
  await run(a.id, "after eviction");
  expect(JSON.stringify(requests.at(-1)?.messages)).toContain("one");
  providers.editKey(providerId, a.keyId, { secret: "updated-sentinel" });
  await run(a.id, "rotate");
  expect(requests.at(-1)).toMatchObject({
    auth: "Bearer updated-sentinel",
    proxy: "proxy-sentinel",
  });
  providers.edit(providerId, { headers: [{ name: "X-Proxy", value: "next-sentinel" }] });
  history.editAgent(a.agent, {
    modelSelection: { providerId, keyId: a.keyId, model: "different" },
    instructions: null,
  });
  await run(a.id, "refresh");
  expect(requests.at(-1)).toMatchObject({ model: "different", proxy: "next-sentinel" });
  expect(requests.at(-1)?.messages[0].content).toBe("Policy A");
  expect(scratch()).toEqual(before);
  const key = join(p.host.home, "providers.key");
  renameSync(key, key + ".save");
  expect(() => send(a.id, "blocked")).toThrow("providers.key");
  renameSync(key + ".save", key);
  expect(requests).toHaveLength(5);
  unlinkSync(join(p.host.dir, "binding-builtin:pi.json"));
  const pending = send(a.id, "fresh");
  await wait(a.id, "awaiting_context");
  providers.editKey(providerId, a.keyId, { secret: "confirmed-sentinel" });
  p.sessions.confirm(a.id, pending);
  await wait(a.id);
  expect(scratch()).toHaveLength(1);
  expect(scratch()).not.toEqual(before);
  expect(requests.at(-1)?.auth).toBe("Bearer confirmed-sentinel");
  expect(requests.at(-1)?.messages.map((m) => m.content)).toEqual(["Policy A", "fresh"]);
  const stop = send(a.id, "hold");
  await expect.poll(() => requests.length).toBe(7);
  turns.cancel(a.id, stop);
  await wait(a.id);
  expect(turns.list(a.id).at(-1)?.stopReason).toBe("cancelled");
  expect(JSON.stringify(history.conversation(a.id))).not.toMatch(/Policy|sentinel|blocked/);
  for (const name of readdirSync(p.host.dir, { recursive: true, encoding: "utf8" })) {
    const file = join(p.host.dir, name);
    if (statSync(file).isFile()) expect(readFileSync(file, "utf8")).not.toContain("sentinel");
  }
}, 35000);

test("external context blocks stay private across interrupted delivery, reuse and confirmed replacement", async () => {
  const p = await pair(),
    h = p.store.history;
  const a = h.editAgent(p.agent, { instructions: { mode: "append", text: "private-context" } });
  const id = h.createConversation(a.agentId).conversationId;
  h.editAgent(a, { instructions: null });
  const send = (text: string) => p.sessions.submit(id, crypto.randomUUID(), text).turn.turnId;
  const state = () => p.store.turns.list(id).at(-1)?.state;
  send("first");
  await expect.poll(state).toBe("stopped");
  send("exit");
  await expect.poll(state).toBe("outcome_unknown");
  const next = send("pending");
  await expect.poll(state).toBe("awaiting_context");
  p.sessions.confirm(id, next);
  await expect.poll(state).toBe("stopped");
  const prompts = p
    .trace()
    .filter((r) => r.method === "session/prompt")
    .map((r) => r.params.prompt.map((b: { text: string }) => b.text));
  expect(prompts).toEqual([["private-context", "first"], ["exit"], ["private-context", "pending"]]);
  expect(JSON.stringify([h.conversations(), h.conversation(id)])).not.toContain("private-context");
  expect(
    h
      .conversation(id)
      .messages.filter((m) => m.role === "user")
      .map((m) => m.text),
  ).toEqual(["first", "exit", "pending"]);
});

test("enabled access fences older hosts before admission, promotion, credentials and prompt", async () => {
  const store = new Store(":memory:"),
    f = await mcpFixture(),
    sessions = new Coordinator(store, () => true);
  onTestFinished(() => {
    sessions.close();
    store.close();
    f.close();
  });
  const { daemonId } = store.create("Studio");
  const agent = store.history.createAgent({
    daemonId,
    runtimeId: "local",
    workspace: "scratch",
    name: "Test",
  });
  const id = store.history.createConversation(agent.agentId).conversationId;
  const send = vi.fn<SessionPeer["send"]>(() => true);
  const peer = {
    identity: { daemonId, generation: 1, instanceId: crypto.randomUUID() },
    assistants: true,
    send,
  };
  sessions.connected(peer);
  const saved = store.mcp.create(f.settings),
    sid = saved.serverId;
  const loaded = await store.mcp.check(sid, saved.revision, true);
  let link = store.mcp.save(agent.agentId, sid, {
    serverId: sid,
    serverRevision: loaded.revision,
    catalogRevision: loaded.catalogRevision,
    access: [{ name: "read", level: "allow" }],
  });
  const set = (level: "disabled" | "ask") => {
    const { revision, serverRevision, catalogRevision } = link;
    link = store.mcp.save(agent.agentId, sid, {
      revision,
      serverRevision,
      catalogRevision,
      access: [{ name: "read", level }],
    });
  };
  const requestId = crypto.randomUUID(),
    submit = () => sessions.submit(id, requestId, "Hello");
  expect(sessions.telegramFailure(agent)).toBe("unsupported_daemon");
  expect(submit).toThrow(expect.objectContaining({ code: "unsupported_daemon" }));
  expect(() => sessions.enqueue(id, { requestId, text: "Hello" })).toThrow();
  expect(store.history.conversation(id).messages).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  set("disabled");
  expect(sessions.telegramFailure(agent)).toBeUndefined();
  const turn = submit().turn;
  const next = { requestId: crypto.randomUUID(), text: "follow up" };
  sessions.enqueue(id, next);
  set("ask");
  const owner = store.turns.identity(store.turns.row(turn.turnId)!);
  sessions.receive(peer, {
    jsonrpc: "2.0",
    method: "sessions.progress",
    params: {
      owner,
      sequence: 1,
      event: { kind: "ready", session: { sessionId: "s", bindingId: crypto.randomUUID() } },
    },
  });
  expect(() => sessions.resumeQueue(id, next.requestId)).toThrow();
  expect(store.turns.queue(id)).toEqual([next]);
  expect(send.mock.calls.map(([c]) => c.method)).toEqual(["sessions.start", "sessions.cancel"]);
  expect(JSON.stringify(send.mock.calls)).not.toMatch(/private-token|catalogId/);
});

test("shares one MCP endpoint across real WSS, Pi and external Web and Telegram sessions", async () => {
  const frames = vi.spyOn(WebSocket.prototype, "send");
  onTestFinished(() => {
    frames.mockRestore();
  });
  const p = await pair(),
    f = await mcpFixture(),
    { baseUrl, requests } = await localModel();
  onTestFinished(() => f.close());
  const { mcp, bots, providers, history, routes, turns } = p.store;
  const { providerId } = providers.create({ name: "Test", baseUrl, auth: { mode: "bearer" } });
  const { keyId } = providers.createKey(providerId, { name: "Work", secret: "model-only" });
  const pi = history.createAgent({
    daemonId: p.agent.daemonId,
    name: "Built-in",
    runtimeId: "builtin:pi",
    workspace: p.host.home,
    modelSelection: { providerId, keyId, model: "tools" },
  });
  const web = history.createConversation(pi.agentId).conversationId;
  const write = { ...readTool, name: "write" },
    newTool = { ...readTool, name: "new_tool" };
  f.page = async () => ({ tools: [readTool, write] });
  const saved = mcp.create(f.settings),
    sid = saved.serverId;
  await mcp.check(sid, saved.revision, true);
  const assign = (agentId: string, name: string, level: "allow" | "ask") => {
    const { revision: serverRevision, catalogRevision } = mcp.get(sid);
    mcp.save(agentId, sid, {
      serverId: sid,
      serverRevision,
      catalogRevision,
      access: [{ name, level }],
    });
  };
  assign(pi.agentId, "read", "allow");
  assign(p.agent.agentId, "write", "ask");
  const wait = async (id: string, state = "stopped") => {
    await expect.poll(() => turns.list(id).at(-1)?.state, { timeout: 12000 }).toBe(state);
    return turns.list(id).at(-1)!;
  };
  const run = async (id: string, text = "mcp") => {
    p.sessions.submit(id, crypto.randomUUID(), text);
    await wait(id);
  };
  const calls = () => f.requests.filter((r) => r.method === "tools/call").map((r) => r.params.name);
  await run(web);
  expect(calls()).toEqual(["read"]);
  expect(turns.list(web).at(-1)?.tools).toMatchObject([{ title: "MCP", status: "completed" }]);
  expect(turns.list(web, "mcp").at(-1)?.tools).toMatchObject([
    { mcp: { server: "Tasks", remoteTool: "read" }, status: "completed", position: 1 },
  ]);
  expect(requests[0].tools?.map((t) => t.function.name)).toEqual([
    expect.stringMatching(/^Tasks_read_/),
  ]);
  expect(requests[1].messages.at(-1)).toMatchObject({ role: "tool", content: "Done" });
  await run(p.id, "mcp list");
  expect(p.messages().at(-1)!.text).toMatch(/^Tasks_write_\w+$/);
  bots.api = new TelegramApi(async () =>
    Response.json({ ok: true, result: { is_bot: true, id: 1, username: "test_bot" } }),
  );
  const { botId } = await bots.create("1:token");
  for (const [agentId, user] of [
    [pi.agentId, 10],
    [p.agent.agentId, 11],
  ] as const) {
    bots.connect(agentId, botId, bots.get(botId).revision);
    bots.update(agentId, botId, {
      revision: bots.get(botId).revision,
      enabled: true,
      settings: { ...defaults(), private: { enabled: true, users: [String(user)] } },
    });
  }
  function send(user: number, n: number) {
    const message = normalize(
      {
        message_id: n,
        from: { id: user, is_bot: false },
        chat: { id: user, type: "private" },
        date: Math.floor(Date.now() / 1000),
        text: "mcp",
      },
      bots.get(botId).identity,
    )!;
    return routes.receive(botId, message, p.sessions)!.conversationId!;
  }
  await wait(send(10, 1));
  const approvals = new Set<string>();
  for (const [index, decision] of ["allow_once", "reject_once"].entries()) {
    const chat = send(11, index + 2);
    const turn = await wait(chat, "awaiting_permission");
    const [review] = turn.permissions;
    expect(review).toMatchObject({
      origin: "mcp",
      remoteTool: "write",
      arguments: '{"id":"value"}',
    });
    approvals.add(review.permissionId);
    const identity = { server: "Tasks", remoteTool: "write" };
    const [activity] = turns.list(chat, "mcp").at(-1)!.tools;
    expect(activity).toMatchObject({ mcp: identity, status: "pending" });
    expect(activity.toolCallId).not.toBe(review.permissionId);
    p.sessions.decide(chat, turn.turnId, review.permissionId, decision);
    expect((await wait(chat)).permissions).toEqual([]);
    expect(turns.list(chat, "mcp").at(-1)?.tools).toContainEqual({
      ...activity,
      status: index === 0 ? "completed" : "failed",
      title: index === 0 ? "MCP" : "MCP request declined or expired",
    });
  }
  expect(approvals.size).toBe(2);
  expect(calls()).toEqual(["read", "read", "write"]);
  const set = (name: string, level: "allow" | "disabled") => {
    const { revision, serverRevision, catalogRevision } = mcp.connection(pi.agentId, sid);
    mcp.save(pi.agentId, sid, {
      revision,
      serverRevision,
      catalogRevision,
      access: [{ name, level }],
    });
  };
  set("read", "disabled");
  await run(web);
  expect(requests.at(-1)?.messages.at(-1)).toMatchObject({
    role: "tool",
    content: "Permission denied.",
  });
  expect(calls()).toHaveLength(3);
  f.page = async () => ({ tools: [readTool, write, newTool] });
  await mcp.check(sid, mcp.get(sid).revision, true);
  expect(mcp.connection(pi.agentId, sid).access.find((a) => a.name === "new_tool")?.level).toBe(
    "disabled",
  );
  set("new_tool", "allow");
  // Rotate the model key to replace the warm process and resume the same private session.
  providers.editKey(providerId, keyId, { secret: "updated-model-only" });
  await run(web);
  expect(requests.at(-1)?.tools?.map((t) => t.function.name)).toEqual([
    expect.stringMatching(/^Tasks_new_tool_/),
  ]);
  expect(requests.at(-1)?.messages.filter((m) => m.role === "tool")).toHaveLength(3);
  expect(calls()).toEqual(["read", "read", "write", "new_tool"]);
  const traffic = JSON.stringify(frames.mock.calls.map(([value]) => value));
  expect(traffic).toContain("mcp.call");
  const root = join(p.host.dir, "pi-sessions", web);
  const persisted = readdirSync(root).map((file) => readFileSync(join(root, file), "utf8"));
  const dashboard = [
    mcp.list(),
    mcp.catalog(sid),
    history.conversation(web),
    turns.list(web),
    mcp.connections(pi.agentId),
  ];
  expect(
    JSON.stringify([traffic, p.trace(), persisted, dashboard, requests, p.events]),
  ).not.toMatch(/private-token|\$KEY-literal/);
  expect(
    f.requests
      .filter((r) => r.method === "tools/call")
      .every((r) => r.headers.authorization === "Bearer private-token"),
  ).toBe(true);
}, 45000);

test("live Debug over management SSE and WSS isolates Pi and external traffic across warm reuse and recovery", async () => {
  const p = await pair(),
    { providers, history, turns } = p.store;
  const { baseUrl, requests } = await localModel();
  const { providerId } = providers.create({
    name: "Local",
    baseUrl,
    auth: { mode: "bearer" },
    headers: [{ name: "X-Proxy", value: "private-sentinel" }],
  });
  const { keyId } = providers.createKey(providerId, { name: "Team", secret: "key-sentinel" });
  const agent = history.createAgent({
    daemonId: p.agent.daemonId,
    name: "Pi",
    runtimeId: "builtin:pi",
    modelSelection: { model: "example", providerId, keyId },
    workspace: p.host.home,
    instructions: { mode: "append", text: "Be brief." },
  });
  const pi = history.createConversation(agent.agentId).conversationId;
  const http = management(
    new Daemons(p.store, "wss://localhost/ws", (id) => p.endpoint.registration(id)),
    p.store,
    p.endpoint,
    p.sessions,
  );
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const root =
    "http://127.0.0.1:" + (http.address() as AddressInfo).port + "/api/v1/conversations/";
  const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
  const readers: AbortController[] = [];
  onTestFinished(() => {
    for (const r of readers) r.abort();
    http.endStreams();
    http.closeAllConnections();
    http.close();
    for (const log of logs) log.mockRestore();
  });
  async function watch(id: string) {
    const controller = new AbortController();
    readers.push(controller);
    const response = await fetch(root + id + "/debug", {
      signal: controller.signal,
      headers: { "Last-Event-ID": "5" },
    });
    const stream = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    const events: DebugEvent[] = [];
    const reading = (async () => {
      let data = "";
      while (true) {
        const { done, value } = await stream.read();
        if (done) break;
        const lines = (data + value).split("\n\n");
        data = lines.pop()!;
        for (const line of lines) {
          if (line.startsWith(":")) continue;
          const event = debugEvent.parse(JSON.parse(line.split("\ndata: ")[1]));
          expect(event.conversationId).toBe(id);
          expect(event.sequence).toBe(events.length + 1);
          events.push(event);
        }
      }
    })().catch((error) => {
      if (!controller.signal.aborted) throw error;
    });
    await expect.poll(() => events.some((e) => e.type === "context"), { timeout: 5000 }).toBe(true);
    const records = () => events.flatMap((e) => (e.type === "exchange" ? [e.record] : []));
    return {
      events,
      records,
      reading,
      close: async () => {
        controller.abort();
        await reading;
      },
    };
  }
  const [a, b] = await Promise.all([watch(pi), watch(p.id)]);
  expect(requests).toEqual([]);
  expect(p.trace()).toEqual([]);
  const send = (text: string) => p.sessions.submit(pi, crypto.randomUUID(), text);
  send("first Pi");
  p.submit("stream");
  const wait = async (id: string) =>
    expect.poll(() => turns.list(id).at(-1)?.state, { timeout: 10000 }).toBe("stopped");
  await Promise.all([wait(pi), wait(p.id)]);
  await expect
    .poll(() => a.records().filter((r) => r.source === "provider" && r.phase === "end").length)
    .toBe(1);
  const outgoing = () =>
    a.records().filter((r) => r.source === "provider" && r.phase === "request");
  expect(outgoing()[0].data.body?.messages).toEqual(requests[0].messages);
  expect(
    a
      .records()
      .filter((r) => r.data.delta)
      .map((r) => r.data.delta),
  ).toEqual(["Hello", " there"]);
  expect(b.records().filter((r) => r.source === "provider")).toHaveLength(0);
  expect(
    b
      .records()
      .filter((r) => r.phase === "request" && r.direction === "out" && r.source === "acp")
      .map((r) => r.operation),
  ).toEqual(p.trace().map((r) => r.method));
  expect(JSON.stringify(b.events)).not.toMatch(/first Pi|Be brief|sentinel|SECRET|foreign/);
  expect(JSON.stringify(a.events)).not.toMatch(/sentinel|first part|tool_call/);
  send("warm");
  await wait(pi);
  await expect.poll(() => outgoing().length).toBe(2);
  expect(a.records().some((r) => r.operation === "reuse")).toBe(true);
  expect(outgoing()[1].data.body?.messages).toEqual(requests[1].messages);
  await a.close();
  const warm = await watch(pi);
  expect(warm.records()).toEqual([]);
  send("after viewer reconnect");
  await wait(pi);
  await expect
    .poll(
      () => warm.records().filter((r) => r.source === "provider" && r.phase === "request").length,
    )
    .toBe(1);
  p.submit("slow");
  await expect.poll(() => b.records().some((r) => r.data.text === "partial ")).toBe(true);
  await p.interrupt();
  await b.reading;
  await warm.reading;
  const recovered = await watch(p.id);
  await wait(p.id);
  await expect.poll(() => recovered.records().some((r) => r.data.text === "complete")).toBe(true);
  expect(recovered.records().some((r) => r.phase === "request" || r.data.text === "partial ")).toBe(
    false,
  );
  expect(p.trace().filter((r) => r.method === "session/prompt")).toHaveLength(2);
  expect(requests).toHaveLength(3);
  await recovered.close();
  const markers = a.records().flatMap((r) => r.processId ?? []);
  expect(markers.length).toBeGreaterThan(0);
  const ordinary = await Promise.all(
    [pi, p.id].flatMap((id) =>
      ["", "/turns"].map(async (suffix) => (await fetch(root + id + suffix)).text()),
    ),
  );
  const files = readdirSync(p.host.dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(p.host.dir, name))
    .filter((file) => statSync(file).isFile());
  const dbFiles = readdirSync(p.host.home)
    .filter((file) => file.startsWith("db"))
    .map((file) => join(p.host.home, file));
  expect(dbFiles.length).toBeGreaterThan(0);
  for (const contents of [
    ...ordinary,
    JSON.stringify(logs.map((log) => log.mock.calls)),
    ...files.concat(dbFiles).map((file) => readFileSync(file, "utf8")),
  ]) {
    expect(contents).not.toContain(markers[0]);
    expect(contents).not.toMatch(/debug\.event|observationId|firstContentMs/);
  }
}, 30000);
