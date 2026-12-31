import { test, expect, onTestFinished } from "vite-plus/test";
import {
  sessionLimits,
  type SessionReply,
  type SessionCommand,
  type TurnEvent,
} from "@agent-gateway/protocol";
import { agentFixture } from "./test-agent";
import { Registry } from "./registry";

async function setup(text: string, options: Partial<typeof sessionLimits> = {}) {
  const { start, host, trace } = agentFixture("full", options);
  const registry = new Registry(host, start.owner.daemonId, { ...sessionLimits, ...options });
  onTestFinished(() => registry.close());
  const replies: SessionReply[] = [];
  const send = (msg: SessionReply) => replies.push(msg);
  const request = (cmd: SessionCommand) => registry.receive(cmd, send);
  const { daemonId, generation } = start.owner;
  const hello = () =>
    request({ jsonrpc: "2.0", method: "sessions.hello", params: { daemonId, generation } });
  hello();
  const first = replies[0];
  if (!("method" in first) || first.method !== "sessions.instance") throw Error();
  const owner = { ...start.owner, ...first.params },
    rpc = { jsonrpc: "2.0", id: "s:1" } as const;
  const params = { ...start, owner, text };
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
  return { registry, hello, events, request, replies, owner, rpc, params, trace, prompt };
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
