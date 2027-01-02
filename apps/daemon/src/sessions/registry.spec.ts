import { test, expect, onTestFinished } from "vite-plus/test";
import {
  sessionLimits,
  type SessionReply,
  type SessionCommand,
  type TurnEvent,
} from "@agent-gateway/protocol";
import { agentFixture } from "./test-agent";
import { Registry } from "./registry";

async function setup(text: string, options: Partial<typeof sessionLimits> = {}, mode = "full") {
  const { start, host, trace } = agentFixture(mode, options);
  const registry = new Registry(host, start.owner.daemonId, { ...sessionLimits, ...options });
  onTestFinished(() => registry.close());
  const replies: SessionReply[] = [];
  const send = (msg: SessionReply) => replies.push(msg);
  const request = (cmd: SessionCommand) => registry.receive(cmd, send, mode !== "full");
  const { daemonId, generation } = start.owner;
  const hello = () =>
    request({ jsonrpc: "2.0", method: "sessions.hello", params: { daemonId, generation } });
  hello();
  const first = replies[0];
  if (!("method" in first) || first.method !== "sessions.instance") throw Error();
  const owner = { ...start.owner, ...first.params },
    rpc = { jsonrpc: "2.0", id: "s:1" } as const;
  const params = { ...start, owner, text, instructions: { mode: "append" as const, text: "once" } };
  request({ ...rpc, method: "sessions.start", params });
  const events = () =>
    replies.flatMap((r): TurnEvent[] =>
      "method" in r && r.method === "sessions.progress" ? [r.params] : [],
    );
  await expect.poll(() => events().length).toBe(1);
  const ready = events()[0].event;
  if (ready.kind !== "ready") throw Error();
  const prompt = () =>
    request({
      jsonrpc: "2.0",
      method: "sessions.prompt",
      params: { owner, sequence: 1, session: ready.session },
    });
  return { ready, registry, hello, events, request, replies, owner, rpc, params, trace, prompt };
}
test("ordinary ACKs, duplicates and mixed scopes cannot authorize a prompt", async () => {
  const p = await setup("hello");
  p.request({ jsonrpc: "2.0", method: "sessions.ack", params: { owner: p.owner, sequence: 1 } });
  p.request({ ...p.rpc, method: "sessions.start", params: p.params });
  expect(p.replies.at(-1)).toMatchObject({ result: { status: "known" } });
  p.request({ ...p.rpc, method: "sessions.start", params: { ...p.params, text: "changed" } });
  expect(p.replies.at(-1)).toMatchObject({ result: { status: "rejected" } });
  expect(p.trace().some((r) => r.method === "session/prompt")).toBe(false);
  p.prompt();
  p.prompt();
  await expect.poll(() => p.events().at(-1)?.event.kind).toBe("stopped");
  expect(p.trace().filter((r) => r.method === "session/prompt")).toHaveLength(1);
});
test("expired disconnected requests, crossed owner and lost decision response cannot select twice", async () => {
  const p = await setup("allow", { choice: 400 });
  p.prompt();
  await expect.poll(() => p.events().length).toBe(3);
  const reviews = p
    .events()
    .map((e) => e.event)
    .filter((e) => e.kind === "permission");
  const decide = (i: number, owner = p.owner) =>
    p.request({
      ...p.rpc,
      method: "sessions.decide",
      params: {
        owner,
        permissionId: reviews[i].permission.permissionId,
        optionId: "yes" + (i + 1),
      },
    });
  decide(0, { ...p.owner, conversationId: crypto.randomUUID() });
  expect(p.replies.at(-1)).toMatchObject({ result: { status: "rejected" } });
  decide(0);
  p.registry.disconnect();
  decide(1);
  await expect.poll(() => p.trace().filter((r) => r.result?.outcome).length).toBe(2);
  p.hello();
  p.request({ ...p.rpc, method: "sessions.reconcile", params: { owner: p.owner, sequence: 3 } });
  decide(1);
  decide(0);
  expect(
    p
      .trace()
      .filter((r) => r.result)
      .map((r) => r.result.outcome.outcome),
  ).toEqual(["selected", "cancelled"]);
});
test("disconnected lease expires even with no gateway", async () => {
  const p = await setup("ignore", { recovery: 100 });
  p.prompt();
  await expect.poll(() => p.events().length).toBe(2);
  const pid = p.trace()[0].pid;
  p.registry.disconnect();
  await expect
    .poll(() => {
      try {
        process.kill(pid, 0);
        return false;
      } catch {
        return true;
      }
    })
    .toBe(true);
  p.hello();
  p.request({ ...p.rpc, method: "sessions.reconcile", params: { owner: p.owner, sequence: 1 } });
  expect(p.replies.at(-1)).toMatchObject({ result: { status: "missing" } });
});
test("bounded backlog stops work without confirming a result", async () => {
  const p = await setup("stream", { buffer: 1800 });
  p.prompt();
  await expect.poll(() => p.events().at(-1)?.event.kind).toBe("unknown");
  expect(p.events().some((e) => e.event.kind === "text")).toBe(true);
});
test("a full offline buffer still retains a terminal event for reconciliation", async () => {
  const p = await setup("stream", { buffer: 2000 });
  p.prompt();
  p.registry.disconnect();
  await expect.poll(() => p.trace().at(-1)?.method).toBe("session/prompt");
  p.hello();
  p.request({ ...p.rpc, method: "sessions.reconcile", params: { owner: p.owner, sequence: 1 } });
  await expect.poll(() => p.events().at(-1)?.event.kind).toBe("unknown");
  expect(p.events().map((e) => e.sequence)).toEqual(p.events().map((_, i) => i + 1));
});
test.each(["injected", "promptRequired", "startedNewTurn", "bad", "race", "hang"])(
  "accounts for one steering request: %s",
  async (text) => {
    const p = await setup("wait", { turn: 2000 }, "codex");
    expect(p.ready).toMatchObject({ steering: true });
    p.prompt();
    await expect.poll(() => p.events().length).toBe(2);
    const params = {
      owner: p.owner,
      inputId: crypto.randomUUID(),
      session: p.ready.session,
      deadline: p.params.deadline,
      text,
    };
    const steer = (extra: Partial<typeof params> = {}) =>
      p.request({ ...p.rpc, method: "sessions.steer", params: { ...params, ...extra } });
    steer({ owner: { ...p.owner, conversationId: crypto.randomUUID() } });
    steer({ deadline: 1 });
    steer({ session: { ...params.session, sessionId: "another" } });
    steer();
    steer();
    expect(p.replies.at(-1)).toMatchObject({ result: { status: "known" } });
    if (text !== "hang") {
      await expect.poll(() => p.events().some((e) => e.event.kind === "steered")).toBe(true);
      expect(p.events().find((e) => e.event.kind === "steered")?.event).toMatchObject({
        inputId: params.inputId,
        outcome:
          text === "race"
            ? "injected"
            : ["bad", "startedNewTurn"].includes(text)
              ? "unknown"
              : text,
      });
    }
    if (text === "injected" || text === "promptRequired")
      p.request({ ...p.rpc, method: "sessions.cancel", params: { owner: p.owner } });
    await expect
      .poll(
        () =>
          p.events().filter((e) => ["stopped", "failed", "unknown"].includes(e.event.kind)).length,
        { timeout: 3500 },
      )
      .toBe(1);
    expect(p.trace().filter((r) => r.method === "session/prompt")).toHaveLength(1);
    expect(p.trace().find((r) => r.method === "session/prompt").params.prompt).toEqual([
      { type: "text", text: "once" },
      { type: "text", text: "wait" },
    ]);
    expect(p.trace().find((r) => r.method === "_session/steering").params.prompt).toEqual([
      { type: "text", text },
    ]);
    expect(p.trace().filter((r) => r.method === "_session/steering")).toMatchObject([
      { params: { _meta: { steering: { idleBehavior: "promptRequired" } } } },
    ]);
  },
);
test("steering cannot answer permission waits or overtake another correction", async () => {
  const p = await setup("allow", {}, "claude");
  p.prompt();
  await expect.poll(() => p.events().length).toBe(3);
  for (const text of ["first", "second"])
    p.request({
      ...p.rpc,
      method: "sessions.steer",
      params: {
        text,
        inputId: crypto.randomUUID(),
        owner: p.owner,
        deadline: p.params.deadline,
        session: p.ready.session,
      },
    });
  await expect.poll(() => p.events().length).toBe(5);
  expect(
    p
      .events()
      .slice(3)
      .map((e) => e.event),
  ).toMatchObject([{ outcome: "promptRequired" }, { outcome: "promptRequired" }]);
  expect(p.trace().filter((r) => r.method === "_session/steering")).toHaveLength(0);
});

test("diagnostic pressure never enters the sequence or reconciliation backlog", async () => {
  const p = await setup("hi");
  const { turnId: _turnId, ...binding } = p.owner;
  const scope = { ...binding, subscriptionId: crypto.randomUUID(), boundary: crypto.randomUUID() };
  const debug: string[] = [];
  p.registry.observers.receive(
    { jsonrpc: "2.0", method: "debug.subscribe", params: scope },
    (frame) => {
      debug.push(frame.method);
      return false;
    },
  );
  p.registry.observers.emit(p.owner, {
    source: "acp",
    processId: crypto.randomUUID(),
    direction: "in",
    phase: "notification",
    operation: "session/update",
    at: 1,
    data: { text: "transient" },
  });
  p.registry.disconnect();
  p.hello();
  const offset = p.replies.length;
  p.request({ ...p.rpc, method: "sessions.reconcile", params: { owner: p.owner, sequence: 0 } });
  expect(p.replies.slice(offset)).toMatchObject([
    { result: { status: "known" } },
    { method: "sessions.progress", params: { sequence: 1 } },
  ]);
  expect(JSON.stringify(p.replies)).not.toContain("transient");
  expect(debug).toEqual(["debug.ready", "debug.event"]);
  p.prompt();
  await expect.poll(() => p.events().at(-1)?.event.kind).toBe("stopped");
  expect(p.events().at(-1)?.sequence).toBe(3);
});
