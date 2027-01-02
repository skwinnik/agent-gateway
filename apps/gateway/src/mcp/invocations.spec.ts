import { randomUUID as uuid } from "node:crypto";
import { expect, vi, test, onTestFinished } from "vite-plus/test";
import { type McpRequest, type SessionCommand, type Progress } from "@agent-gateway/protocol";
import { Store } from "../store";
import { Coordinator } from "../coordinator";
import { fixture } from "./fixture";
import type { Level } from "./contract";

async function setup(level: Level = "allow") {
  let now = Date.now();
  const f = await fixture(),
    store = new Store(":memory:", () => now),
    sessions = new Coordinator(
      store,
      () => true,
      () => now,
    );
  onTestFinished(() => {
    sessions.close();
    store.close();
    f.close();
  });
  const { daemonId } = store.create("Studio");
  const { agentId } = store.history.createAgent({
    daemonId,
    runtimeId: "local",
    workspace: "scratch",
    name: "Test",
  });
  const { conversationId: id } = store.history.createConversation(agentId);
  const mcp = store.mcp,
    saved = mcp.create(f.settings),
    sid = saved.serverId;
  const loaded = await mcp.check(sid, saved.revision, true);
  mcp.save(agentId, sid, {
    serverId: sid,
    serverRevision: loaded.revision,
    catalogRevision: loaded.catalogRevision,
    access: [{ name: "read", level }],
  });
  function set(level: Level) {
    const { revision, serverRevision, catalogRevision } = mcp.connection(agentId, sid);
    return mcp.save(agentId, sid, {
      revision,
      serverRevision,
      catalogRevision,
      access: [{ name: "read", level }],
    });
  }
  const send = vi.fn((_cmd: SessionCommand) => true);
  const peer = {
    identity: { daemonId, generation: 1, instanceId: uuid() },
    mcp: true,
    assistants: true,
    send,
  };
  sessions.connected(peer);
  const { turnId } = sessions.submit(id, uuid(), "hello").turn;
  const cmd = send.mock.calls[0][0];
  if (cmd.method !== "sessions.start" || !("catalogId" in cmd.params)) throw Error();
  const { owner, catalogId } = cmd.params;
  const signal = new AbortController().signal;
  const page = await sessions.mcp(
    peer,
    {
      jsonrpc: "2.0",
      method: "mcp.list",
      id: "m:" + uuid(),
      params: { owner, catalogId, offset: 0 },
    },
    signal,
  );
  if (page.kind !== "page") throw Error();
  const session = { bindingId: uuid(), sessionId: "session" };
  const request = (): Extract<McpRequest, { method: "mcp.call" }> => ({
    jsonrpc: "2.0",
    method: "mcp.call",
    id: "m:" + uuid(),
    params: { owner, session, catalogId, handle: page.tools[0].handle, arguments: { id: "value" } },
  });
  const call = (r = request()) => sessions.mcp(peer, r, signal);
  let sequence = 0;
  const progress = (event: Progress) =>
    sessions.receive(peer, {
      jsonrpc: "2.0",
      method: "sessions.progress",
      params: { owner, sequence: ++sequence, event },
    });
  const ready = () => progress({ kind: "ready", session });
  const calls = () => f.requests.filter((r) => r.method === "tools/call");
  const view = () => store.turns.view(store.turns.row(turnId)!);
  return {
    ready,
    request,
    call,
    signal,
    peer,
    f,
    calls,
    sessions,
    store,
    set,
    sid,
    send,
    turnId,
    id,
    progress,
    view,
    advance: (ms: number) => {
      now += ms;
      sessions.tick();
    },
  };
}

test("requires live registration, authorized binding, issued handle, valid schema and current access", async () => {
  const p = await setup();
  expect((await p.call()).kind).toBe("failure");
  p.ready();
  const r = p.request();
  for (const fields of [
    { session: { ...r.params.session, bindingId: uuid() } },
    { handle: uuid() },
    { catalogId: uuid() },
    { owner: { ...r.params.owner, conversationId: uuid() } },
    { arguments: { id: 123 } },
  ]) {
    expect((await p.call({ ...p.request(), params: { ...r.params, ...fields } })).kind).toBe(
      "failure",
    );
  }
  expect((await p.sessions.mcp({ ...p.peer }, r, p.signal)).kind).toBe("failure");
  const route = vi.spyOn(p.store.history, "control").mockImplementationOnce(() => {
    throw Error();
  });
  expect((await p.call()).kind).toBe("failure");
  route.mockRestore();
  expect(p.calls()).toHaveLength(0);
  p.store.mcp.edit(p.sid, { revision: p.store.mcp.get(p.sid).revision, token: "private-next" });
  p.f.call = async () => ({
    content: [{ type: "text", text: "success" }],
    structuredContent: { ok: true },
  });
  expect(await p.call(r)).toMatchObject({ kind: "result", structuredContent: { ok: true } });
  expect(await p.call(r)).toMatchObject({ kind: "failure" });
  expect(p.calls()).toHaveLength(1);
  expect(p.calls()[0]).toMatchObject({
    headers: { authorization: "Bearer private-next" },
    params: { name: "read", arguments: { id: "value" } },
  });
  p.set("disabled");
  const count = p.f.requests.length;
  expect((await p.call()).kind).toBe("failure");
  expect(p.f.requests).toHaveLength(count);
  expect(JSON.stringify(p.send.mock.calls)).not.toContain("private-");
});
test("rejects tool errors, unsupported content, oversize results and echoed secrets without retry", async () => {
  const p = await setup();
  p.ready();
  for (const result of [
    { isError: true, content: [] },
    { content: [{ type: "image", mimeType: "image/png", data: "WA==" }] },
    ...["private-token", "x".repeat(220000)].map((text) => ({ content: [{ type: "text", text }] })),
  ]) {
    p.f.call = async () => result;
    expect((await p.call()).kind).toBe("failure");
  }
  expect(p.calls()).toHaveLength(4);
  expect(JSON.stringify(p.view())).not.toContain("private-");
});

test("binds concurrent identical calls to separate one-time choices and excludes native approvals", async () => {
  const p = await setup("ask");
  p.ready();
  const calls = [p.call(), p.call()];
  await expect.poll(() => p.view().permissions.length).toBe(2);
  const [first, second] = p.view().permissions;
  expect(first).toMatchObject({
    origin: "mcp",
    server: "Tasks",
    remoteTool: "read",
    arguments: '{"id":"value"}',
    options: [{ kind: "allow_once" }, { kind: "reject_once" }],
  });
  const decide = (id: string, opt: string) => p.sessions.decide(p.id, p.turnId, id, opt);
  expect(() => decide(first.permissionId, "allow_always")).toThrow();
  p.progress({ kind: "resolved", permissionId: first.permissionId });
  const native = {
    permissionId: uuid(),
    expiresAt: first.expiresAt,
    tool: first.tool,
    options: [{ optionId: "yes", kind: "allow_always" as const, name: "Yes" }],
  };
  p.progress({ kind: "permission", permission: native });
  p.progress({ kind: "permission", permission: { ...native, permissionId: first.permissionId } });
  expect(p.view().permissions).toHaveLength(3);
  decide(native.permissionId, "yes");
  expect(p.calls()).toHaveLength(0);
  decide(first.permissionId, "allow_once");
  expect(() => decide(first.permissionId, "reject_once")).toThrow(
    expect.objectContaining({ code: "permission_conflict" }),
  );
  decide(second.permissionId, "reject_once");
  expect((await Promise.all(calls)).map((r) => r.kind).sort()).toEqual(["failure", "result"]);
  expect(p.view().tools.map((tool) => tool.title)).toContain("MCP request declined or expired");
  expect(p.calls()).toHaveLength(1);
  expect(p.send.mock.calls.filter(([c]) => c.method === "sessions.decide")).toHaveLength(1);
  expect(p.view().permissions).toEqual([]);
  expect(
    p.store.bots.db.prepare("SELECT data FROM turnPermissions WHERE origin='mcp'").all(),
  ).toEqual([{ data: "{}" }, { data: "{}" }]);
});
test("rejects unsafe reviews and rechecks the published catalog before executing", async () => {
  const p = await setup("ask");
  p.ready();
  for (const value of ["x".repeat(2050), "token=secret", "private-token", "text\u202e"]) {
    const r = p.request();
    r.params.arguments = { id: value };
    expect((await p.call(r)).kind).toBe("failure");
  }
  const pending = p.call();
  await expect.poll(() => p.view().permissions.length).toBe(1);
  const choice = p.view().permissions[0];
  await p.store.mcp.check(p.sid, p.store.mcp.get(p.sid).revision, true);
  if (p.view().permissions.length)
    p.sessions.decide(p.id, p.turnId, choice.permissionId, "allow_once");
  expect((await pending).kind).toBe("failure");
  expect(p.calls()).toHaveLength(0);
});

test.each([
  "access",
  "endpoint",
  "rotation",
  "disconnect",
  "stop",
  "expiry",
  "restart",
  "rollback",
])("revokes outstanding reviews on %s and keeps grants transactional", async (mode) => {
  const p = await setup("ask");
  p.ready();
  const request = p.request(),
    pending = p.call(request);
  await expect.poll(() => p.view().permissions.length).toBe(1);
  const id = p.view().permissions[0].permissionId;
  const approve = () => p.sessions.decide(p.id, p.turnId, id, "allow_once");
  const { mcp } = p.store,
    revision = mcp.get(p.sid).revision;
  switch (mode) {
    case "access":
      p.set("allow");
      p.set("ask");
      break;
    case "endpoint":
      mcp.edit(p.sid, { revision, url: p.f.settings.url + "/new", auth: "none" });
      break;
    case "rotation":
      mcp.edit(p.sid, { revision, token: "replacement" });
      break;
    case "disconnect":
      p.sessions.disconnected(p.peer);
      break;
    case "stop":
      p.store.turns.cancel(p.id, p.turnId);
      break;
    case "expiry":
      p.advance(301000);
      break;
    case "restart": {
      p.sessions.close();
      const replacement = new Coordinator(p.store, () => true);
      onTestFinished(() => replacement.close());
      break;
    }
    case "rollback":
      expect(() =>
        p.store.history.transaction(() => {
          p.set("disabled");
          throw Error();
        }),
      ).toThrow();
      expect(p.view().permissions).toHaveLength(1);
      approve();
      p.set("disabled");
      break;
  }
  expect(p.view().permissions).toEqual([]);
  expect(() => approve()).toThrow();
  expect((await pending).kind).toBe("failure");
  expect((await p.call(request)).kind).toBe("failure");
  expect(p.calls()).toHaveLength(0);
});
test("reports uncertainty after dispatch without repeating a call or persisting arguments", async () => {
  const p = await setup();
  p.ready();
  const r = p.request();
  p.f.call = () => new Promise(() => {});
  const pending = p.call(r);
  await expect.poll(() => p.calls().length).toBe(1);
  p.set("disabled");
  expect(await pending).toEqual({ kind: "failure", reason: "uncertain" });
  expect(p.view().tools[0].title).toBe("MCP outcome unknown");
  p.set("allow");
  expect((await p.call(r)).kind).toBe("failure");
  expect(p.calls()).toHaveLength(1);
  expect(JSON.stringify(p.store.bots.db.prepare("SELECT * FROM mcpCalls").all())).not.toContain(
    "value",
  );
});
