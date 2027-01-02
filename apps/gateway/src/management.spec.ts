import { fixture as mcpFixture, readTool } from "./mcp/fixture";
import { Coordinator } from "./coordinator";
import { resources, snapshot, turnChange, mcpSnapshot, mcpTurnChange } from "./resources";
import { client } from "./client";
import { z } from "zod";
import {
  runtimeRequest,
  RuntimeError,
  runtimeFailures,
  type RuntimeCode,
} from "@agent-gateway/protocol";
import type { ListModels, RemoteCall } from "./remote";
import { runtimeApi, runtimeMethods, needsRevision } from "./contract";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { api } from "./contract";
import { Daemons } from "./daemons";
import { management } from "./management";
import { Store } from "./store";

const now = Date.parse("2026-01-01T10:00:00Z");
const url = "wss://public.example/ws";
const remote = vi.fn<RemoteCall>();
const listModels = vi.fn<ListModels>();
let store: Store;
let sessions: Coordinator;
let registered = false;
let dir: string;
let db: DatabaseSync;
let server: ReturnType<typeof management>;
let base: string;
let list: string;
const input = { name: "Build Mac", mode: "run" };

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "management-"));
  const file = join(dir, "gateway.db");
  store = new Store(file, () => now);
  db = new DatabaseSync(file);
  remote.mockReset();
  listModels.mockReset();
  registered = false;
  sessions = new Coordinator(
    store,
    () => registered,
    () => now,
  );
  server = management(
    new Daemons(store, url, () => undefined),
    store,
    { call: remote, listModels },
    sessions,
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  list = base + "/api/v1/daemons";
});

afterEach(() => {
  server.endStreams();
  server.close();
  server.closeAllConnections();
  store.close();
  db.close();
  rmSync(dir, { recursive: true });
  vi.restoreAllMocks();
});

function post(body: string, headers: Record<string, string> = {}) {
  return fetch(list, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
  });
}

test.each(["run", "setup"])("create %s once and retrieve only safe fields", async (mode) => {
  const log = vi.spyOn(console, "log");
  const err = vi.spyOn(console, "error");
  expect(await (await fetch(list)).json()).toEqual({ daemons: [] });
  const response = await post(JSON.stringify({ ...input, mode }));
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const result = api.create.result.parse(await response.json());
  const { daemonId, name, state, command, expiresAt } = result;
  expect(name).toBe(input.name);
  expect(expiresAt).toBe("2026-01-01T10:15:00.000Z");
  expect(command).toContain(` ${mode} --url '${url}' --token 'st_`);
  const safe = { daemonId, name, state, os: null, version: null };
  expect(await (await fetch(list + "/" + daemonId)).json()).toEqual(safe);
  expect(await (await fetch(list)).json()).toEqual({ daemons: [safe] });
  const token = command.split("'")[3];
  const rejected = await post(JSON.stringify({ ...input, token }));
  expect(await rejected.text()).not.toContain(token);
  expect(JSON.stringify([log.mock.calls, err.mock.calls])).not.toContain(token);
  expect(store.redeem(token).daemonId).toBe(daemonId);
});

async function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ error: { code, message: expect.any(String) } });
}

test("invalid inputs and unknown IDs have distinct errors without mutation", async () => {
  for (const body of [
    "{",
    "null",
    "[]",
    ...[
      { name: "x" },
      { ...input, mode: "stop" },
      { ...input, extra: true },
      ...["  ", "a".repeat(129), "x\n", "x\u0080"].map((name) => ({ ...input, name })),
    ].map((value) => JSON.stringify(value)),
  ])
    await failure(await post(body), 400, "invalid_request");
  await failure(await fetch(list + "/bad"), 400, "invalid_request");
  await failure(await fetch(list + "/" + crypto.randomUUID()), 404, "daemon_not_found");
  expect(store.records()).toEqual([]);
});

test("DELETE removes one ID, returns no content and reports repeated deletion", async () => {
  const { daemonId, token } = store.create(input.name);
  const other = store.create(input.name);
  const binding = { daemonId, name: "Agent", workspace: "/work", runtimeId: "work" };
  const a = store.history.createAgent(binding);
  const b = store.history.createAgent({ ...binding, daemonId: other.daemonId });
  const first = store.history.createConversation(a.agentId);
  const second = store.history.createConversation(b.agentId);
  const target = list + "/" + daemonId;
  const response = await fetch(target, { method: "DELETE" });
  expect(response.status).toBe(204);
  expect(store.history.agent(a.agentId).available).toBe(false);
  expect(store.history.conversation(first.conversationId)).toMatchObject({
    snapshot: first.snapshot,
    readOnlyReason: "daemon_deleted",
  });
  expect(store.history.conversation(second.conversationId)).toEqual(second);
  expect(response.headers.has("content-type")).toBe(false);
  expect(await response.text()).toBe("");
  expect(() => store.redeem(token)).toThrow("invalidToken");
  await failure(await fetch(target), 404, "daemon_not_found");
  await failure(await fetch(target, { method: "DELETE" }), 404, "daemon_not_found");
  expect((await (await fetch(list)).json()).daemons).toEqual([
    expect.objectContaining({ daemonId: other.daemonId }),
  ]);
});

test("invalid or forbidden DELETE requests and storage failures preserve access", async () => {
  const { daemonId, token } = store.create(input.name);
  const target = list + "/" + daemonId;
  const method = "DELETE";
  await failure(await fetch(list + "/bad", { method }), 400, "invalid_request");
  await failure(await fetch(target + "/extra", { method }), 400, "invalid_request");
  await failure(await fetch(list + "/" + crypto.randomUUID(), { method }), 404, "daemon_not_found");
  await failure(
    await fetch(target, { method, headers: { origin: "http://foreign.example" } }),
    403,
    "forbidden",
  );
  const status = await new Promise((resolve, reject) => {
    request(target, { method, headers: { host: "foreign.example" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    })
      .on("error", reject)
      .end();
  });
  expect(status).toBe(403);
  vi.spyOn(store, "delete").mockImplementationOnce(() => {
    throw Error("private details");
  });
  await failure(await fetch(target, { method, headers: { origin: base } }), 500, "internal_error");
  expect(store.redeem(token).daemonId).toBe(daemonId);
});

test("unknown API routes cannot return dashboard HTML", async () => {
  const res = await fetch(base + "/api/v1/unknown", { headers: { Accept: "text/html" } });
  expect(res.headers.get("content-type")).toContain("application/json");
  await failure(res, 404, "not_found");
});

test("storage errors are generic and leave no partial record", async () => {
  vi.spyOn(store, "create").mockImplementation(() => {
    throw Error("private details");
  });
  const response = await post(JSON.stringify(input));
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: { code: "internal_error", message: "The gateway could not complete this request." },
  });
  expect(store.records()).toEqual([]);
});

test("rejects foreign browser origins, rebinding hosts, non-JSON and oversized bodies", async () => {
  const body = JSON.stringify(input);
  for (const origin of ["null", "http://foreign.example", base + "0"])
    await failure(await post(body, { origin }), 403, "forbidden");
  const status = await new Promise((resolve) => {
    const req = request(
      list,
      { method: "POST", headers: { host: "foreign.example", "content-type": "application/json" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.end(body);
  });
  expect(status).toBe(403);
  await failure(await post(body, { "Content-Type": "text/plain" }), 400, "invalid_request");
  await failure(await post(" ".repeat(8192) + body), 400, "invalid_request");
  expect(store.records()).toEqual([]);
  const accepted = await post(body, { origin: base });
  expect(accepted.status).toBe(201);
  expect(accepted.headers.has("access-control-allow-origin")).toBe(false);
});

test("the published operations match the typed client and HTTP response fields", async () => {
  const { client, DaemonNotFound } = await import("./client");
  const document = await (await fetch(base + "/api/v1/openapi.json")).json();
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((path, init) =>
    original(typeof path === "string" ? base + path : path, init),
  );
  const created = await client.create({ name: input.name, mode: "setup" });
  const detail = await client.detail(created.daemonId);
  const collection = await client.list();
  expect(collection.daemons).toEqual([detail]);
  const stream = document.paths[api.events.path].get.responses[200].content["text/event-stream"];
  expect(stream.example).toContain("event: daemons");
  expect(stream["x-event-data-schema"]).toEqual(
    document.paths[api.list.path].get.responses[200].content["application/json"].schema,
  );
  for (const [route, payload] of [
    [api.create, created],
    [api.detail, detail],
    [api.list, collection],
  ] as const) {
    const operation = document.paths[route.path][route.method.toLowerCase()];
    const response = operation.responses[route.status].content["application/json"];
    expect(response.schema.required.sort()).toEqual(Object.keys(payload).sort());
    expect(
      operation.responses[500].content["application/json"].schema.properties.error.properties.code
        .const,
    ).toBe("internal_error");
  }
  expect(
    document.paths[api.create.path].post.requestBody.content["application/json"].schema.properties
      .mode.enum,
  ).toEqual(["run", "setup"]);
  const deletion = document.paths[api.detail.path].delete;
  expect(deletion.parameters).toEqual(document.paths[api.detail.path].get.parameters);
  expect(deletion.requestBody).toBeUndefined();
  expect(deletion.responses[204].content).toBeUndefined();
  for (const status of [400, 403, 404, 500])
    expect(deletion.responses[status]).toEqual(
      document.paths[api.detail.path].get.responses[status],
    );
  await expect(client.delete(created.daemonId)).resolves.toBeUndefined();
  await expect(client.detail(created.daemonId)).rejects.toBeInstanceOf(DaemonNotFound);
  await expect(client.delete(created.daemonId)).rejects.toBeInstanceOf(DaemonNotFound);
});
const revision = "c".repeat(64),
  runtimeId = "work";
const selection = {
  kind: "custom" as const,
  command: "tool",
  args: ["sensitive"],
  env: { TOKEN: "secret" },
};
const checked = { runtimeId, revision, check: { protocolVersion: 1 as const, capabilities: [] } };
const samples = {
  "runtimes.list": {
    revision,
    runtimes: [{ runtimeId, command: "tool", lastCheck: { status: "passed" as const } }],
  },
  "runtimes.discover": { candidates: [], hints: [] },
  "runtimes.registry": { choices: [] },
  "runtimes.check": checked,
  "runtimes.add": checked,
  "runtimes.replace": checked,
  "runtimes.remove": { runtimeId, revision },
};
test("every runtime path and documented client operation, including input variants", async () => {
  const { client } = await import("./client");
  const { daemonId } = store.create("Studio");
  const original = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation((path, init) =>
    original(typeof path === "string" && path.startsWith("/") ? base + path : path, init),
  );
  const spec = await (await fetch("/api/v1/openapi.json")).json();
  const prefix = "/api/v1/daemons/{daemonId}/";
  expect(
    Object.keys(spec.paths)
      .filter((path) => path.startsWith(prefix))
      .sort(),
  ).toEqual(
    [
      "runtime-candidates",
      "runtime-registry",
      "runtimes",
      "runtimes/{runtimeId}",
      "runtimes/{runtimeId}/check",
    ].map((path) => prefix + path),
  );
  expect(runtimeMethods).toHaveLength(7);
  for (const method of runtimeMethods) {
    const route = runtimeApi[method];
    const op = spec.paths[route.path][route.method.toLowerCase()];
    expect(op.operationId).toBe(method);
    expect(op.parameters.some((p: { name: string }) => p.name === "revision")).toBe(
      needsRevision(method),
    );
    expect(op.responses[route.status]).toBeDefined();
    expect(op.responses[504].description).toContain("outcome_unknown");
    const path =
      route.path.replace("{daemonId}", daemonId).replace("{runtimeId}", runtimeId) +
      (needsRevision(method) ? "?revision=" + revision : "");
    const data =
      method === "runtimes.add"
        ? { runtimeId, selection }
        : method === "runtimes.replace"
          ? { selection }
          : undefined;
    const params = runtimeRequest.parse({
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      method,
      params: {
        ...(needsRevision(method) ? { revision } : {}),
        ...(route.path.includes("{runtimeId}") ? { runtimeId } : {}),
        ...data,
      },
    }).params;
    remote.mockResolvedValue(samples[method]);
    const res = await fetch(path, {
      method: route.method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    expect(res.status).toBe(route.status);
    expect(await res.json()).toEqual(samples[method]);
    expect(remote).toHaveBeenLastCalledWith(daemonId, method, params);
    expect(await client.runtimes(daemonId, method, params)).toEqual(samples[method]);
    if ("input" in route) {
      const examples = op.requestBody.content["application/json"].examples;
      expect(Object.keys(examples)).toEqual(["detected", "registry", "custom"]);
      for (const example of Object.values(examples) as { value: unknown }[]) {
        const body = route.input.parse(example.value);
        await client.runtimes(daemonId, method, { runtimeId, revision, selection: body.selection });
      }
    }
  }
});
test("no launch overrides, missing revisions, ambiguous paths or excessive input", async () => {
  const { daemonId } = store.create("Studio");
  const path = list + "/" + daemonId + "/runtimes";
  const add = JSON.stringify({ runtimeId, selection });
  for (const [suffix, method, body] of [
    ["?revision=" + revision, "POST", JSON.stringify({ agentId: runtimeId, selection })],
    ["?revision=" + revision, "POST", JSON.stringify({ agentId: runtimeId, runtimeId, selection })],
    ["", "POST", add],
    ["?revision=x", "POST", add],
    ["/work", "PUT", "{}"],
    ["/work", "DELETE", ""],
    ["/work/check", "POST", add],
    ["/work/check?revision=" + revision, "POST", ""],
    ["/work%2Fmore/check", "POST", ""],
    [
      "?revision=" + revision,
      "POST",
      JSON.stringify({ runtimeId, selection: { kind: "registry", archive: "https://bad.test" } }),
    ],
  ]) {
    await failure(
      await fetch(path + suffix, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body || undefined,
      }),
      400,
      "invalid_request",
    );
  }
  await failure(
    await fetch(path + "?revision=" + revision, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: " ".repeat(33000) + add,
    }),
    400,
    "too_large",
  );
  expect(remote).not.toHaveBeenCalled();
  await failure(
    await fetch(list + "/" + crypto.randomUUID() + "/runtimes"),
    404,
    "daemon_not_found",
  );
});
test("safe failures, trusted proxy origin, no settings in logs, events or daemon records", async () => {
  const { daemonId } = store.create("Studio");
  const path = list + "/" + daemonId + "/runtimes";
  const previous = store.records();
  const logs = vi.spyOn(console, "log");
  const post = () =>
    fetch(path + "?revision=" + revision, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ runtimeId, selection }),
    });
  for (const code of Object.keys(runtimeFailures) as RuntimeCode[]) {
    remote.mockRejectedValueOnce(new RuntimeError(code));
    await failure(await post(), runtimeFailures[code][0], code);
  }
  remote.mockResolvedValueOnce(checked);
  expect((await post()).status).toBe(201);
  await failure(
    await fetch(path, {
      headers: { origin: "https://external.test", "x-forwarded-host": "external.test" },
    }),
    403,
    "forbidden",
  );
  expect(store.records()).toEqual(previous);
  const events = await fetch(base + "/api/v1/events");
  const reader = events.body!.getReader();
  const text = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  expect(text + JSON.stringify(logs.mock.calls)).not.toMatch(/sensitive|secret|TOKEN|work/);
});

test("retired canary routes never reach a daemon", async () => {
  const { daemonId } = store.create("Studio");
  const host = list + "/" + daemonId;
  for (const [method, suffix] of [
    ["GET", "agents"],
    ["GET", "agent-candidates"],
    ["GET", "agent-registry"],
    ["POST", "agents?revision=" + revision],
    ["PUT", "agents/work?revision=" + revision],
    ["POST", "agents/work/check"],
    ["DELETE", "agents/work?revision=" + revision],
  ]) {
    const response = await fetch(host + "/" + suffix, {
      method,
      headers: { "Content-Type": "application/json" },
      body:
        method === "PUT"
          ? JSON.stringify({ selection })
          : suffix.startsWith("agents?")
            ? JSON.stringify({ agentId: runtimeId, selection })
            : undefined,
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  }
  expect(remote).not.toHaveBeenCalled();
  expect((await fetch(host)).status).toBe(200);
});

function connectClient() {
  const original = globalThis.fetch;
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((path, init) =>
      original(typeof path === "string" && path.startsWith("/") ? base + path : path, init),
    );
}

async function verifyPublished(routes: (keyof typeof resources)[]) {
  const spec = await (await fetch("/api/v1/openapi.json")).json();
  for (const key of routes) {
    const route = resources[key];
    const op = spec.paths[route.path][route.method.toLowerCase()];
    expect(op.operationId).toBe(key);
    if ("input" in route) {
      const body = op.requestBody.content["application/json"];
      expect(body.schema).toEqual(z.toJSONSchema(route.input));
      route.input.parse(body.example);
    }
    const response = op.responses[route.status];
    if (route.status === 204) expect(response.content).toBeUndefined();
    else expect(response.content["application/json"].schema).toEqual(z.toJSONSchema(route.result));
    for (const status of [400, 403, 500]) expect(op.responses[status]).toBeDefined();
  }
}

function binding() {
  return {
    daemonId: store.create("Studio").daemonId,
    runtimeId,
    name: "Developer",
    workspace: "/app",
  };
}

test("all published top-level agent operations round-trip through the typed client", async () => {
  connectClient();
  await verifyPublished(["listAgents", "getAgent", "createAgent", "editAgent", "deleteAgent"]);
  remote.mockResolvedValue(samples["runtimes.list"]);
  const input = binding();
  const a = await client.createAgent(input);
  expect(a).toMatchObject({
    ...input,
    available: true,
    environmentRevision: 1,
    chatCount: 0,
    writableChatCount: 0,
  });
  expect(await client.getAgent(a.agentId)).toEqual(a);
  expect(await client.listAgents()).toEqual({ agents: [a] });
  expect(await client.editAgent(a.agentId, { name: "New" })).toEqual({ ...a, name: "New" });
  expect(remote).toHaveBeenCalledExactlyOnceWith(input.daemonId, "runtimes.list", {});
  await client.deleteAgent(a.agentId);
  expect(await client.listAgents()).toEqual({ agents: [] });
  await expect(client.getAgent(a.agentId)).rejects.toMatchObject({ code: "agent_not_found" });
});

test.each(["work", "builtin:pi"])(
  "workspace choices are independent of %s and bind without filesystem access",
  async (runtimeId) => {
    connectClient();
    const { daemonId, name } = binding();
    const { providerId } = store.providers.create({
      name: "Local",
      baseUrl: "http://localhost/v1",
      auth: { mode: "none" },
    });
    const pi = runtimeId === "builtin:pi";
    remote.mockResolvedValue({
      revision,
      runtimes: [pi ? { runtimeId, builtin: true } : { runtimeId, command: "external" }],
    });
    const config = {
      daemonId,
      runtimeId,
      name,
      ...(pi && { modelSelection: { providerId, keyId: null, model: "test" } }),
    };
    const workspace = join(dir, "missing");
    const a = await client.createAgent(config);
    expect(a.workspace).toBe("scratch");
    const chat = store.history.createConversation(a.agentId);
    expect((await client.createAgent({ ...config, workspace })).workspace).toBe(workspace);
    expect((await client.createAgent({ ...config, workspace: "scratch" })).workspace).toBe(
      "scratch",
    );
    for (const bad of [config, { ...config, workspace: "relative" }]) {
      await failure(await write("agents/" + a.agentId, bad, "PATCH"), 400, "invalid_request");
      expect(await client.getAgent(a.agentId)).toEqual({
        ...a,
        chatCount: 1,
        writableChatCount: 1,
      });
    }
    for (const path of [workspace, workspace, "scratch"]) {
      const moved = await client.editAgent(a.agentId, { ...config, workspace: path });
      expect(moved).toMatchObject({
        ...config,
        workspace: path,
        environmentRevision: path === workspace ? 2 : 3,
      });
      expect(store.history.conversation(chat.conversationId)).toMatchObject({
        canSend: false,
        snapshot: { workspace: "scratch", environmentRevision: 1 },
      });
    }
    expect(existsSync(workspace)).toBe(false);
    expect(remote.mock.calls.every(([, method]) => method === "runtimes.list")).toBe(true);
  },
);

function write(path: string, body: unknown, method = "POST") {
  return fetch(base + "/api/v1/" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("validate complete bindings and distinguish missing records, unavailable hosts and repair", async () => {
  const input = binding();
  for (const field of [
    { name: " " },
    { name: "A".repeat(129) },
    { daemonId: "bad" },
    { runtimeId: "Bad" },
    { extra: true },
    { workspace: "none" },
    { workspace: "" },
    { workspace: null },
    { workspace: "/" + "a".repeat(16384) },
    { workspace: "rel" },
    { workspace: "C:\\work" },
    { workspace: "/x\n" },
    { workspace: "/x\u0080" },
  ])
    await failure(await write("agents", { ...input, ...field }), 400, "invalid_request");
  await failure(
    await write("agents", { ...input, daemonId: crypto.randomUUID() }),
    404,
    "daemon_not_found",
  );
  expect(remote).not.toHaveBeenCalled();
  for (const code of ["unsupported_daemon", "daemon_unavailable"] as const) {
    remote.mockRejectedValueOnce(new RuntimeError(code));
    await failure(await write("agents", input), 503, code);
  }
  remote.mockResolvedValueOnce({ revision, runtimes: [] });
  await failure(await write("agents", input), 404, "runtime_not_found");
  expect(store.history.agents()).toEqual([]);
  const a = store.history.createAgent(input);
  const target = "agents/" + a.agentId;
  for (const edit of [
    {},
    { workspace: "/new" },
    { name: "New", runtimeId },
    { available: true },
    { environmentRevision: 3 },
  ])
    await failure(await write(target, edit, "PATCH"), 400, "invalid_request");
  remote.mockResolvedValueOnce({ runtimeId, revision });
  expect(
    (
      await fetch(list + "/" + input.daemonId + "/runtimes/work?revision=" + revision, {
        method: "DELETE",
      })
    ).status,
  ).toBe(200);
  remote.mockClear();
  expect(await (await write(target, { name: "B" }, "PATCH")).json()).toMatchObject({
    available: false,
    name: "B",
    environmentRevision: 1,
  });
  expect(remote).not.toHaveBeenCalled();
  remote.mockResolvedValue(samples["runtimes.list"]);
  const repair = { ...input, workspace: "/remote/../path with spaces" };
  for (let i = 0; i < 2; i++)
    expect(await (await write(target, repair, "PATCH")).json()).toMatchObject({
      ...repair,
      available: true,
      environmentRevision: 2,
    });
  store.history.deleteAgent(a.agentId);
  for (const method of ["GET", "DELETE", "PATCH"])
    await failure(
      await write(target, method === "PATCH" ? { name: "New" } : undefined, method),
      404,
      "agent_not_found",
    );
});

test("in-flight agent saves reject concurrent edits and roll back failed chat locks", async () => {
  const a = store.history.createAgent(binding());
  const chat = store.history.createConversation(a.agentId);
  const target = "agents/" + a.agentId;
  const move = { ...binding(), workspace: "/new", name: "Moved" };
  let resume!: () => void;
  remote.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resume = () => resolve(samples["runtimes.list"]);
      }),
  );
  const pending = write(target, move, "PATCH");
  await vi.waitFor(() => expect(remote).toHaveBeenCalledOnce());
  const renamed = await (await write(target, { name: "Renamed" }, "PATCH")).json();
  resume();
  await failure(await pending, 409, "agent_changed");
  remote.mockResolvedValue(samples["runtimes.list"]);
  db.exec(
    `CREATE TRIGGER reject_lock AFTER UPDATE ON conversations BEGIN SELECT RAISE(ABORT,'private'); END`,
  );
  await failure(await write(target, move, "PATCH"), 500, "internal_error");
  await failure(await write(target, undefined, "DELETE"), 500, "internal_error");
  expect(store.history.agent(a.agentId)).toEqual(renamed);
  expect(store.history.conversation(chat.conversationId).canSend).toBe(true);
});

test("Web conversations preserve history, filters, activity order and manual archive state", async () => {
  connectClient();
  await verifyPublished([
    "listConversations",
    "createConversation",
    "getConversation",
    "updateConversation",
  ]);
  const a = store.history.createAgent(binding());
  const { agentId } = a;
  const first = await client.createConversation(agentId);
  const second = await client.createConversation(agentId);
  const id = first.conversationId;
  expect(first).toMatchObject({
    source: "web",
    messages: [],
    snapshot: { daemonId: a.daemonId, daemonName: "Studio", environmentRevision: 1 },
  });
  expect(await client.getConversation(id)).toEqual(first);
  expect((await client.listConversations()).conversations.map((c) => c.conversationId)).toEqual(
    [id, second.conversationId].sort(),
  );
  const saved = await client.updateConversation(id, { title: "Project", archived: true });
  expect(await client.updateConversation(id, { archived: true })).toEqual(saved);
  expect(saved).toMatchObject({ lastActivityAt: first.lastActivityAt, canSend: true });
  store.history.deleteAgent(agentId);
  const query = { archived: true, agentId, status: "read-only" as const, q: "OJEC" };
  const result = await client.listConversations(query);
  expect(result.conversations).toMatchObject([
    { conversationId: id, agentName: a.name, canSend: false },
  ]);
  expect(result.conversations[0]).not.toHaveProperty("messages");
  for (const field of [
    { q: "abc" },
    { status: "active" as const },
    { agentId: crypto.randomUUID() },
  ])
    expect((await client.listConversations({ ...query, ...field })).conversations).toEqual([]);
  expect((await client.listConversations()).conversations).toHaveLength(1);
  expect(await client.updateConversation(id, { archived: false })).toMatchObject({
    archivedAt: null,
    snapshot: first.snapshot,
    agentDeleted: true,
    readOnlyReason: "agent_deleted",
  });
  await expect(client.createConversation(agentId)).rejects.toMatchObject({
    code: "agent_not_found",
  });
});

test("reject forged conversation fields, invalid queries, unavailable agents and deletion", async () => {
  const { agentId, daemonId } = store.history.createAgent(binding());
  for (const field of [
    { source: "web" },
    { snapshot: {} },
    { messages: [] },
    { workspace: "/app" },
    { agentId: "bad" },
  ])
    await failure(await write("conversations", { agentId, ...field }), 400, "invalid_request");
  expect(store.history.conversations()).toEqual([]);
  const chat = store.history.createConversation(agentId);
  const target = "conversations/" + chat.conversationId;
  for (const edit of [
    {},
    { archived: 1 },
    { title: " " },
    { messages: [] },
    { readOnlyReason: null },
    { snapshot: {} },
    { title: "Test", source: "web" },
  ])
    await failure(await write(target, edit, "PATCH"), 400, "invalid_request");
  await failure(await write(target, undefined, "DELETE"), 404, "not_found");
  for (const query of ["q=a&q=b", "archived=1", "source=web", "agentId=x", "status=bad"])
    await failure(await fetch(base + "/api/v1/conversations?" + query), 400, "invalid_request");
  expect(store.history.conversation(chat.conversationId)).toEqual(chat);
  store.delete(daemonId);
  await failure(await write("conversations", { agentId }), 409, "agent_unavailable");
});

test("an archived Web send commits once before a racing move, then rejects stale sends", async () => {
  connectClient();
  await verifyPublished(["sendMessage"]);
  const a = store.history.createAgent(binding());
  const { conversationId: id } = await client.createConversation(a.agentId);
  const archived = await client.updateConversation(id, { archived: true });
  let resume!: () => void;
  remote.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resume = () => resolve(samples["runtimes.list"]);
      }),
  );
  const move = client.editAgent(a.agentId, binding());
  await vi.waitFor(() => expect(remote).toHaveBeenCalledOnce());
  const { messages } = await client.sendMessage(id, "First\n  request");
  expect(messages).toMatchObject([
    { role: "user", text: "First\n  request", simulated: false },
    { role: "assistant", simulated: true, text: expect.stringContaining("Simulated") },
  ]);
  expect((await client.listConversations({ archived: true })).conversations).toMatchObject([
    { title: "First request", preview: messages[1].text, canSend: true },
  ]);
  resume();
  await move;
  const locked = await client.getConversation(id);
  expect(locked).toMatchObject({
    messages,
    archivedAt: archived.archivedAt,
    readOnlyReason: "environment_changed",
  });
  await expect(client.sendMessage(id, "late")).rejects.toMatchObject({
    code: "conversation_read_only",
  });
  expect(await client.getConversation(id)).toEqual(locked);
  expect(remote).toHaveBeenCalledOnce();
});

test("send validates text, rejects other sources, and rolls back an incomplete pair", async () => {
  const a = store.history.createAgent(binding());
  const chat = store.history.createConversation(a.agentId);
  const target = "conversations/" + chat.conversationId + "/messages";
  for (const body of [
    { text: " \n" },
    { text: "a".repeat(16385) },
    { text: "\0test" },
    { text: 42 },
    { text: "hello", role: "user" },
  ])
    await failure(await write(target, body), 400, "invalid_request");
  await failure(await write(target, { text: "x".repeat(66000) }), 400, "invalid_request");
  db.exec(
    `CREATE TRIGGER reject_reply AFTER INSERT ON messages WHEN NEW.role='assistant' BEGIN SELECT RAISE(ABORT,'secret'); END`,
  );
  await failure(await write(target, { text: "private" }), 500, "internal_error");
  expect(store.history.conversation(chat.conversationId)).toEqual(chat);
  db.exec("UPDATE conversations SET source='external'");
  await failure(await write(target, { text: "private" }), 409, "source_read_only");
  expect(store.history.conversation(chat.conversationId)).toMatchObject({
    status: "active",
    canSend: false,
    messages: [],
  });
  expect(remote).not.toHaveBeenCalled();
});

test("every agent and chat operation enforces listener trust and no-store", async () => {
  for (const route of Object.values(resources)) {
    const target = base + route.path.replace(/\{\w+\}/g, crypto.randomUUID());
    const method = route.method;
    const foreign = await fetch(target, { method, headers: { Origin: "https://foreign.example" } });
    expect(foreign.headers.get("cache-control")).toBe("no-store");
    await failure(foreign, 403, "forbidden");
    const status = await new Promise((resolve, reject) => {
      request(target, { method, headers: { host: "foreign.example" } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
        .on("error", reject)
        .end();
    });
    expect(status).toBe(403);
    const response = await fetch(target, { method });
    expect(response.headers.get("cache-control")).toBe("no-store");
    await response.body?.cancel();
  }
  expect(remote).not.toHaveBeenCalled();
});

test("errors, application logs and daemon events never include chat data", async () => {
  const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
  const a = store.history.createAgent(binding());
  const chat = store.history.createConversation(a.agentId);
  const marker = "private transcript canary";
  const path = "conversations/" + chat.conversationId + "/messages";
  const saved = await write(path, { text: marker });
  expect(saved.headers.get("cache-control")).toBe("no-store");
  expect(saved.status).toBe(201);
  const invalid = await write(path, { text: marker, role: marker });
  expect(await invalid.text()).not.toContain(marker);
  for (const id of ["bad", crypto.randomUUID()]) {
    const malformed = id === "bad";
    for (const suffix of ["", "/messages"])
      await failure(
        await write(
          "conversations/" + id + suffix,
          suffix ? { text: marker } : undefined,
          suffix ? "POST" : "GET",
        ),
        malformed ? 400 : 404,
        malformed ? "invalid_request" : "conversation_not_found",
      );
  }
  const events = await fetch(base + "/api/v1/events");
  const reader = events.body!.getReader();
  const data = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  expect(data + JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(marker);
  expect(data).not.toContain(chat.conversationId);
});
function live() {
  const agent = store.history.createAgent(binding());
  const { conversationId: id } = store.history.createConversation(agent.agentId);
  const identity = { daemonId: agent.daemonId, generation: 1, instanceId: crypto.randomUUID() };
  const send = vi.fn((_command: import("@agent-gateway/protocol").SessionCommand) => true);
  const peer = { identity, send };
  const connect = () => {
    registered = true;
    sessions.connected(peer);
  };
  const target = "conversations/" + id + "/turns";
  const input = { requestId: crypto.randomUUID(), text: "live" };
  return { agent, id, peer, send, connect, target, input };
}
test("the queue survives cancellation, can be edited and resumes only at the expected head", async () => {
  connectClient();
  await verifyPublished(["enqueueMessage", "removeQueuedMessage", "resumeQueue"]);
  const { id, connect, send, input } = live();
  connect();
  const active = await client.submitTurn(id, input.requestId, input.text);
  const a = { requestId: crypto.randomUUID(), text: "waiting" };
  const b = { requestId: crypto.randomUUID(), text: "later" };
  await client.enqueueMessage(id, a);
  await client.enqueueMessage(id, b);
  await client.enqueueMessage(id, a);
  await expect(client.enqueueMessage(id, { ...a, text: "changed" })).rejects.toMatchObject({
    code: "request_conflict",
  });
  expect((await client.listTurns(id)).queue).toEqual([a, b]);
  expect(send.mock.calls.filter(([c]) => c.method === "sessions.start")).toHaveLength(1);
  await client.cancelTurn(id, active.turnId);
  await expect(client.resumeQueue(id, b.requestId)).rejects.toMatchObject({
    code: "turn_conflict",
  });
  await client.removeQueuedMessage(id, a.requestId);
  await expect(client.resumeQueue(id, a.requestId)).rejects.toMatchObject({
    code: "turn_conflict",
  });
  const resumed = await client.resumeQueue(id, b.requestId);
  expect(resumed.requestId).toBe(b.requestId);
  expect((await client.listTurns(id)).queue).toBeUndefined();
  expect(store.history.conversation(id).messages.map((m) => m.text)).toEqual(["live", "later"]);
});

test("live route admission, duplicates, scoped IDs, conflicts and legacy simulation", async () => {
  connectClient();
  await verifyPublished([
    "submitTurn",
    "listTurns",
    "getTurn",
    "cancelTurn",
    "continueTurn",
    "decidePermission",
  ]);
  const { id, connect, send, target, input } = live();
  for (const bad of [
    { ...input, requestId: "invalid" },
    { ...input, text: " " },
    { ...input, text: "x".repeat(16385) },
    { ...input, text: "\0" },
    { ...input, env: {} },
    { ...input, text: "\u0001".repeat(16000) + "x" },
  ])
    await failure(await write(target, bad), 400, "invalid_request");
  await failure(await write(target, input), 503, "daemon_unavailable");
  registered = true;
  await failure(await write(target, input), 503, "unsupported_daemon");
  expect(store.history.conversation(id).messages).toEqual([]);
  connect();
  const accepted = await write(target, input);
  expect(accepted.status).toBe(202);
  const turn = await accepted.json();
  const duplicate = await write(target, input);
  expect(duplicate.status).toBe(200);
  expect(await duplicate.json()).toEqual(turn);
  expect(await client.submitTurn(id, input.requestId, input.text)).toEqual(turn);
  expect(await client.getTurn(id, turn.turnId)).toEqual(turn);
  expect(await client.listTurns(id)).toEqual({ availability: "available", turns: [turn] });
  await failure(await write(target, { ...input, text: "other" }), 409, "request_conflict");
  await failure(
    await write(target, { ...input, requestId: crypto.randomUUID() }),
    409,
    "turn_in_progress",
  );
  await expect(client.getTurn(crypto.randomUUID(), turn.turnId)).rejects.toMatchObject({
    code: "turn_not_found",
  });
  expect((await write("conversations/" + id + "/messages", { text: "demo" })).status).toBe(201);
  expect(send).toHaveBeenCalledOnce();
});
test("no start after storage failure, permanent lock or non-Web access", async () => {
  const { agent, connect, send, target, input } = live();
  connect();
  db.exec(
    "CREATE TRIGGER reject_turn AFTER INSERT ON turns BEGIN SELECT RAISE(ABORT,'PRIVATE'); END",
  );
  await failure(await write(target, input), 500, "internal_error");
  db.exec("DROP TRIGGER reject_turn; UPDATE conversations SET source='external'");
  await failure(await write(target, input), 409, "source_read_only");
  db.exec("UPDATE conversations SET source='web'");
  store.history.deleteAgent(agent.agentId);
  await failure(await write(target, input), 409, "conversation_read_only");
  expect(send).not.toHaveBeenCalled();
});
test("only winning HTTP controls reach the owner and Stop keeps the actual result", async () => {
  connectClient();
  const { id, connect, send, target, input } = live();
  connect();
  const { turnId } = await client.submitTurn(id, input.requestId, input.text);
  const owner = store.turns.identity(store.turns.row(turnId)!);
  const session = { sessionId: "one", bindingId: crypto.randomUUID() };
  store.turns.apply({ owner, sequence: 1, event: { kind: "ready", session } });
  const permissionId = crypto.randomUUID();
  store.turns.apply({
    owner,
    sequence: 2,
    event: {
      kind: "permission",
      permission: {
        permissionId,
        expiresAt: now + 1000,
        tool: { toolCallId: "tool", title: "Read" },
        options: [{ optionId: "yes", name: "Yes", kind: "allow_once" }],
      },
    },
  });
  const path = target + "/" + turnId + "/permissions/" + permissionId;
  await failure(await write(path, { optionId: "other" }), 400, "invalid_request");
  await failure(await write(path, { optionId: "yes", allow: true }), 400, "invalid_request");
  const responses = await Promise.all([
    write(path, { optionId: "yes" }),
    write(path, { optionId: "yes" }),
  ]);
  expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([202, 409]);
  expect(send.mock.calls.filter(([c]) => c.method === "sessions.decide")).toHaveLength(1);
  await failure(await write(target + "/" + turnId + "/cancel", {}), 400, "invalid_request");
  expect((await client.cancelTurn(id, turnId)).state).toBe("cancelling");
  store.turns.apply({ owner, sequence: 3, event: { kind: "stopped", reason: "end_turn" } });
  await expect(client.cancelTurn(id, turnId)).rejects.toMatchObject({ code: "turn_conflict" });
  const next = await client.submitTurn(id, crypto.randomUUID(), "later");
  store.turns.apply({
    owner: { ...owner, turnId: next.turnId },
    sequence: 1,
    event: { kind: "lost", bindingId: session.bindingId },
  });
  await failure(
    await write(target + "/" + next.turnId + "/continue", { freshContext: false }),
    400,
    "invalid_request",
  );
  expect((await client.continueTurn(id, next.turnId)).state).toBe("preparing");
  await expect(client.continueTurn(id, next.turnId)).rejects.toMatchObject({
    code: "turn_conflict",
  });
  expect(send.mock.calls.filter(([c]) => c.method === "sessions.continue")).toHaveLength(1);
});
test("permission expiry and mismatches fail before dispatch", async () => {
  connectClient();
  const { id, connect, send, input } = live();
  connect();
  const { turnId } = await client.submitTurn(id, input.requestId, input.text);
  const owner = store.turns.identity(store.turns.row(turnId)!);
  store.turns.apply({
    owner,
    sequence: 1,
    event: { kind: "ready", session: { sessionId: "s", bindingId: crypto.randomUUID() } },
  });
  const permissionId = crypto.randomUUID();
  store.turns.apply({
    owner,
    sequence: 2,
    event: {
      kind: "permission",
      permission: {
        permissionId,
        expiresAt: now + 50,
        tool: { toolCallId: "tool", title: "Read" },
        options: [{ optionId: "yes", name: "Yes", kind: "allow_once" }],
      },
    },
  });
  db.exec("UPDATE turnPermissions SET expiresAt=1");
  await expect(client.decidePermission(id, turnId, permissionId, "yes")).rejects.toMatchObject({
    code: "permission_conflict",
  });
  await expect(
    client.decidePermission(id, turnId, crypto.randomUUID(), "yes"),
  ).rejects.toMatchObject({ code: "permission_not_found" });
  expect(send).toHaveBeenCalledOnce();
});
async function observe(id: string, include?: "mcp") {
  const response = await fetch(
    base + "/api/v1/conversations/" + id + "/events" + (include ? "?include=mcp" : ""),
  );
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  return {
    close: () => reader.cancel(),
    async read() {
      while (!buffer.includes("\n\n")) {
        const next = await reader.read();
        if (next.done) throw Error("ended");
        buffer += next.value;
      }
      const [frame, ...rest] = buffer.split("\n\n");
      buffer = rest.join("\n\n");
      const [event, data] = frame.split("\n");
      const schemas = include ? [mcpSnapshot, mcpTurnChange] : [snapshot, turnChange];
      return schemas[event === "event: snapshot" ? 0 : 1].parse(JSON.parse(data.slice(6)));
    },
  };
}

test("conversation observers share a cursor and only include recorded names on request", async () => {
  connectClient();
  const { id, connect, input } = live();
  connect();
  const { turnId } = await client.submitTurn(id, input.requestId, input.text);
  const call = { toolCallId: "gateway-mcp:m:one", title: "MCP", kind: "other", status: "pending" };
  const legacy = { ...call, toolCallId: "gateway-mcp:m:older", status: "completed" };
  const mcp = { server: "Team / Tasks", remoteTool: "read.item" };
  const save = db.prepare("INSERT INTO turnTools VALUES(?,?,?,1)");
  save.run(turnId, legacy.toolCallId, JSON.stringify(legacy));
  save.run(turnId, call.toolCallId, JSON.stringify({ ...call, mcp }));
  const plain = await observe(id);
  const named = await observe(id, "mcp");
  const compare = async (status: string) => {
    const a = await plain.read(),
      b = await named.read();
    const tools = [
      { ...legacy, position: 1 },
      { ...call, status, position: 1 },
    ];
    expect(a.turns[0].tools).toEqual(tools);
    expect(b).toEqual({
      ...a,
      turns: [{ ...a.turns[0], tools: [tools[0], { ...tools[1], mcp }] }],
    });
    expect(snapshot.safeParse(b).success).toBe(false);
    return b;
  };
  const initial = await compare("pending");
  store.history.transaction(() => {
    store.bots.db
      .prepare("UPDATE turnTools SET data=? WHERE turnId=? AND toolCallId=?")
      .run(JSON.stringify({ ...call, mcp, status: "completed" }), turnId, call.toolCallId);
    store.history.changed(id, turnId);
  });
  const change = await compare("completed");
  expect(change).toMatchObject({ turnId, cursor: initial.cursor + 1 });
  await named.close();
  const resumed = await observe(id, "mcp");
  expect(await resumed.read()).toEqual({ ...initial, cursor: change.cursor, turns: change.turns });
  await Promise.all([plain.close(), resumed.close()]);
  const turn = await client.getTurn(id, turnId);
  expect(turn.tools).toEqual([
    { ...legacy, position: 1 },
    { ...call, position: 1, status: "completed" },
  ]);
  expect((await client.listTurns(id)).turns).toEqual([turn]);
  expect(await client.submitTurn(id, input.requestId, input.text)).toEqual(turn);
  expect((await client.cancelTurn(id, turnId)).tools).toEqual(turn.tools);
});

test("only a single include=mcp is accepted on conversation events", async () => {
  const { id } = live();
  const path = base + "/api/v1/conversations/" + id;
  for (const query of [
    "include",
    "include=other",
    "include=mcp&include=mcp",
    "include=mcp&other=x",
    "mcp=yes",
  ])
    await failure(await fetch(path + "/events?" + query), 400, "invalid_request");
  await failure(await fetch(path + "/turns?include=mcp"), 400, "invalid_request");
});

test("scoped snapshots and changes reach two observers and recover missed state", async () => {
  const { agent, id, connect, target, input } = live();
  connect();
  const other = store.history.createConversation(agent.agentId);
  const a = await observe(id),
    b = await observe(id),
    c = await observe(other.conversationId);
  const initial = await a.read();
  expect(await b.read()).toEqual(initial);
  expect((await c.read()).turns).toEqual([]);
  const accepted = await write(target, input);
  const { turnId } = await accepted.json();
  const change = await a.read();
  expect(change).toMatchObject({ turnId, conversationId: id, cursor: initial.cursor + 1 });
  expect(await b.read()).toEqual(change);
  await a.close();
  store.history.send(id, "canary", () => "demo");
  const after = await b.read();
  expect(after.cursor).toBe(change.cursor + 1);
  const resumed = await observe(id);
  expect(await resumed.read()).toEqual(after);
  const pending = { requestId: crypto.randomUUID(), text: "queue canary" };
  sessions.enqueue(id, pending);
  const update = await b.read();
  expect(update.queue).toEqual([pending]);
  expect(await resumed.read()).toEqual(update);
  const reloaded = await observe(id);
  expect(await reloaded.read()).toEqual(update);
  await reloaded.close();
  store.history.send(other.conversationId, "unrelated", () => "test");
  expect(JSON.stringify(await c.read())).not.toContain("canary");
  await Promise.all([b.close(), c.close(), resumed.close()]);
  expect(store.turns.pending()).toHaveLength(1);
});
test("event schemas and live errors are published without exposing private data", async () => {
  const spec = await (await fetch(base + "/api/v1/openapi.json")).json();
  const route = spec.paths[resources.conversationEvents.path].get;
  const stream = route.responses[200].content["text/event-stream"];
  const shape = stream["x-event-data-schema"];
  expect(shape).toEqual({ snapshot: z.toJSONSchema(snapshot), turn: z.toJSONSchema(turnChange) });
  expect(route.parameters).toContainEqual(
    expect.objectContaining({
      name: "include",
      in: "query",
      required: false,
      schema: z.toJSONSchema(z.literal("mcp")),
    }),
  );
  expect(stream["x-mcp-event-data-schema"]).toEqual({
    snapshot: z.toJSONSchema(mcpSnapshot),
    turn: z.toJSONSchema(mcpTurnChange),
  });
  expect(
    spec.paths[resources.decidePermission.path].post.parameters.map(
      (p: { name: string }) => p.name,
    ),
  ).toEqual(["conversationId", "turnId", "permissionId"]);
  const log = vi.spyOn(console, "error");
  const { connect, target, input } = live();
  connect();
  const marker = "PRIVATE-PROMPT";
  const invalid = await write(target, { ...input, text: marker, env: { key: marker } });
  const events = await fetch(base + "/api/v1/events");
  const reader = events.body!.getReader();
  const content = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  expect(content + (await invalid.text()) + JSON.stringify(log.mock.calls)).not.toContain(marker);
});
import { TelegramApi } from "./telegram/api";
function fakeTelegram() {
  const mock = vi.fn<typeof fetch>(async () =>
    Response.json({
      ok: true,
      result: {
        is_bot: true,
        id: 100,
        username: "test_bot",
        can_join_groups: true,
        can_read_all_group_messages: false,
        has_topics_enabled: true,
      },
    }),
  );
  store.bots.api = new TelegramApi(mock);
  return mock;
}
import { defaults } from "./telegram/policy";
async function withConnection(agentId: string) {
  const b = await client.createBot("100:example");
  await client.createConnection(agentId, b.botId, b.revision);
  return client.getBot(b.botId);
}
test("Telegram management publishes strict revisioned writes and never returns tokens", async () => {
  connectClient();
  fakeTelegram();
  await verifyPublished([
    "listBots",
    "getBot",
    "editBot",
    "deleteBot",
    "createBot",
    "createConnection",
    "getConnection",
    "listConnections",
    "editConnection",
    "deleteConnection",
    "getAssignments",
  ]);
  const agent = store.history.createAgent(binding()),
    token = "100:test_secret";
  const b = await client.createBot(token);
  expect(b.status).toBe("idle");
  expect(b).not.toHaveProperty("enabled");
  await failure(
    await write("gateways/telegram/bots", { token, enabled: true }),
    400,
    "invalid_request",
  );
  expect(b.connectedAgentIds).toEqual([]);
  const old = await fetch(resources.listBots.path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, agentId: agent.agentId }),
  });
  expect(old.headers.get("cache-control")).toBe("no-store");
  await failure(old, 400, "invalid_request");
  expect(await client.listBots()).toEqual({ bots: [b] });
  expect(JSON.stringify(b)).not.toContain(token);
  await expect(client.createBot(token)).rejects.toMatchObject({
    code: "telegram_bot_exists",
  });
  const id = b.botId;
  const updated = await client.editBot(id, { revision: 1, token: "100:rotated" });
  expect(updated.status).toBe("idle");
  await expect(client.editBot(id, { revision: 1, token })).rejects.toMatchObject({
    code: "telegram_bot_changed",
  });
  await expect(client.createConnection(crypto.randomUUID(), id, 2)).rejects.toMatchObject({
    code: "agent_not_found",
  });
  const other = store.history.createAgent(binding());
  store.history.transaction(() => store.history.invalidate(other.agentId, "runtime_deleted"));
  await expect(client.createConnection(other.agentId, id, 2)).rejects.toMatchObject({
    code: "agent_unavailable",
  });
  for (const bad of [
    { revision: 2, extra: true },
    { token },
    { revision: 2, enabled: false },
    { revision: 2, token, enabled: true },
    { revision: 2, settings: defaults() },
    { revision: 2, connections: [] },
    { revision: 2, connectedAgentIds: [] },
    { revision: 2 },
  ])
    await failure(
      await fetch(resources.listBots.path + "/" + id, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(bad),
      }),
      400,
      "invalid_request",
    );
  expect(await client.getBot(id)).toEqual(updated);
  expect(store.bots.token(id)).toBe("100:rotated");
  const a = agent.agentId,
    bid = store.history.createAgent(binding()).agentId;
  const collection = "agents/" + a + "/telegram/connections";
  const pair = collection + "/" + id;
  const path = "/api/v1/" + pair;
  const spec = await (await fetch("/api/v1/openapi.json")).json();
  const botOps = spec.paths[resources.getBot.path];
  const patch = botOps.patch.requestBody.content["application/json"].schema;
  expect(patch.required).toEqual(["revision", "token"]);
  expect(patch.properties).not.toHaveProperty("enabled");
  const account = botOps.get.responses[200].content["application/json"].schema.properties;
  expect(account).not.toHaveProperty("enabled");
  expect(account.status.enum).toEqual(["idle", "connecting", "polling", "error"]);
  expect(
    spec.paths[resources.editConnection.path].patch.requestBody.content["application/json"].schema
      .properties.enabled,
  ).toBeDefined();
  const oldPath = resources.listBots.path + "/" + id;
  for (const [suffix, method] of [
    ["/connections", "PATCH"],
    ["/discoveries", "POST"],
    ["/discoveries/" + a, "GET"],
    ["/discoveries/" + a, "DELETE"],
  ]) {
    expect(spec.paths[resources.getBot.path + suffix.replace(a, "{discoveryId}")]).toBeUndefined();
    await failure(await fetch(oldPath + suffix, { method }), 404, "not_found");
  }
  expect(spec.paths[resources.deleteConnection.path].delete.parameters).toMatchObject([
    { name: "agentId", in: "path" },
    { name: "botId", in: "path" },
    { name: "revision", in: "query", required: true },
  ]);
  expect(await client.listConnections(a)).toEqual({ connections: [] });
  for (const bad of [
    { agentId: a },
    { enabled: true },
    { revision: undefined },
    { botId: "bad" },
    { revision: "2" },
  ])
    await failure(
      await write(collection, { botId: id, revision: 2, ...bad }),
      400,
      "invalid_request",
    );
  await expect(client.getConnection(a, id)).rejects.toMatchObject({
    code: "telegram_connection_not_found",
  });
  await expect(client.getConnection("bad", id)).rejects.toMatchObject({ code: "invalid_request" });
  await expect(client.getConnection(a, "bad")).rejects.toMatchObject({ code: "invalid_request" });
  const created = await client.createConnection(a, id, 2);
  expect(created).toEqual({
    agentId: a,
    botId: id,
    revision: 3,
    enabled: false,
    settings: defaults(),
  });
  expect(await client.listConnections(a)).toEqual({ connections: [created] });
  await expect(client.createConnection(a, id, 3)).rejects.toMatchObject({
    code: "telegram_connection_exists",
  });
  await client.createConnection(bid, id, 3);
  const settings = { ...defaults(), private: { enabled: false, users: ["12"] } };
  const move = { kind: "private" as const, userId: "12", fromAgentId: a };
  for (const bad of [
    {},
    { agentId: a, enabled: true },
    { botId: id, settings },
    { changes: [] },
    { settings: { ...settings, agentId: a } },
    { settings: { ...settings, private: { enabled: true, users: ["01"] } } },
    { settings, moves: [] },
    { enabled: true, moves: [move] },
    { enabled: true, discoveryId: a },
    { revision: undefined, settings },
    { revision: 0, settings },
    { settings, moves: [move, move] },
  ])
    await failure(await write(pair, { revision: 4, ...bad }, "PATCH"), 400, "invalid_request");
  const saved = await client.editConnection(a, id, { revision: 4, settings });
  expect(saved).toEqual({ ...created, settings, revision: 5 });
  const conflict = { revision: 5, settings };
  await expect(client.editConnection(bid, id, conflict)).rejects.toMatchObject({
    code: "telegram_assignment_conflict",
    conflict: { kind: "private", userId: "12", ownerId: a, agentId: bid },
  });
  const res = await write(pair.replace(a, bid), conflict, "PATCH");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.status).toBe(409);
  expect(await res.text()).not.toContain(token);
  expect(await client.getConnection(a, id)).toEqual(saved);
  expect((await client.getAssignments(id)).assignments).toMatchObject([
    { ownerId: a, privateEnabled: false, enabled: false },
  ]);
  await client.editConnection(bid, id, { ...conflict, moves: [move] });
  expect((await client.getConnection(a, id)).settings.private.users).toEqual([]);
  expect((await client.getBot(id)).connectedAgentIds).toEqual([a, bid]);
  for (const query of [
    "",
    "?revision=6&revision=6",
    "?revision=06",
    "?revision=-6",
    "?revision=6.0",
    "?revision=1e2",
    "?revision=6&other=true",
  ])
    await failure(await fetch(path + query, { method: "DELETE" }), 400, "invalid_request");
  await failure(await write(pair + "?revision=6", {}, "DELETE"), 400, "invalid_request");
  await expect(client.deleteConnection(a, id, 5)).rejects.toMatchObject({
    code: "telegram_bot_changed",
  });
  const removed = await fetch(path + "?revision=6", { method: "DELETE" });
  expect(removed.status).toBe(204);
  expect(removed.headers.get("cache-control")).toBe("no-store");
  await client.deleteAgent(bid);
  await expect(client.listConnections(bid)).rejects.toMatchObject({ code: "agent_not_found" });
  expect((await client.getConnection(bid, id)).settings).toEqual(settings);
  for (const attempt of [
    client.editConnection(bid, id, { revision: 7, enabled: true }),
    client.checkConnection(bid, id),
    client.startDiscovery(bid, id, "user", 7),
  ])
    await expect(attempt).rejects.toMatchObject({ code: "agent_not_found" });
  await client.editConnection(bid, id, { revision: 7, enabled: false });
  await client.deleteConnection(bid, id, 8);
  expect((await client.getBot(id)).connectedAgentIds).toEqual([]);
  await client.deleteBot(id);
  await expect(client.getBot(id)).rejects.toMatchObject({ code: "telegram_bot_not_found" });
  expect(remote).not.toHaveBeenCalled();
});
test("readiness uses only safe reads and rejects obsolete findings", async () => {
  connectClient();
  const mock = fakeTelegram();
  await verifyPublished(["checkBot", "checkConnection"]);
  const agent = store.history.createAgent(binding());
  const b = await withConnection(agent.agentId);
  const id = b.botId;
  await client.editConnection(agent.agentId, id, {
    revision: 2,
    settings: {
      ...defaults(),
      groups: [
        {
          chatId: "-5",
          topicScope: "all",
          topics: [],
          audience: { kind: "everyone" },
          response: "all",
        },
      ],
    },
  });
  mock.mockResolvedValueOnce(
    Response.json({
      ok: true,
      result: {
        is_bot: true,
        id: 100,
        username: "bot",
        can_read_all_group_messages: false,
        has_topics_enabled: true,
      },
    }),
  );
  for (const result of [
    { url: "https://private.example" },
    { status: "member" },
    { available_reactions: [] },
  ])
    mock.mockResolvedValueOnce(Response.json({ ok: true, result }));
  const findings = await client.checkConnection(agent.agentId, id);
  expect(findings.results.map((r) => r.status)).toEqual([
    "ready",
    "blocked",
    "ready",
    "warning",
    "warning",
    "warning",
    "unknown",
  ]);
  expect(JSON.stringify(findings)).not.toContain("private.example");
  expect(
    mock.mock.calls.every(([url]) =>
      /\/(getMe|getWebhookInfo|getChatMember|getChat)$/.test(url as string),
    ),
  ).toBe(true);
  expect(store.bots.row(id).offset).toBeNull();
  expect(remote).not.toHaveBeenCalled();
  mock.mockImplementationOnce(async () => {
    store.bots.update(agent.agentId, id, { revision: 3, enabled: false });
    return Response.json({ ok: false });
  });
  await expect(client.checkBot(id)).rejects.toMatchObject({ code: "telegram_bot_changed" });
});
test("the first and last enabled connections control polling across clients", async () => {
  connectClient();
  fakeTelegram();
  const a = store.history.createAgent(binding()).agentId,
    b = store.history.createAgent(binding()).agentId;
  const { botId } = await withConnection(a);
  await client.createConnection(b, botId, 2);
  expect((await client.getBot(botId)).status).toBe("idle");
  await client.editConnection(a, botId, { revision: 3, enabled: true });
  expect((await client.getBot(botId)).status).toBe("connecting");
  expect((await client.getConnection(b, botId)).enabled).toBe(false);
  await client.editConnection(b, botId, { revision: 4, enabled: true });
  await client.editConnection(a, botId, { revision: 5, enabled: false });
  expect((await client.getBot(botId)).status).toBe("connecting");
  await client.deleteConnection(b, botId, 6);
  expect(await client.getBot(botId)).toMatchObject({ status: "idle", connectedAgentIds: [a] });
});

test("readiness reports a lost key without mutating settings or contacting Telegram", async () => {
  connectClient();
  const mock = fakeTelegram();
  const agent = store.history.createAgent(binding());
  const b = await withConnection(agent.agentId);
  unlinkSync(join(dir, "telegram.key"));
  mock.mockClear();
  const findings = await client.checkBot(b.botId);
  expect(findings.results[0]).toMatchObject({
    checkId: "identity",
    status: "blocked",
    message: expect.stringContaining("telegram.key"),
  });
  expect(findings.results.slice(1).every((r) => r.status === "unknown")).toBe(true);
  expect(await client.getBot(b.botId)).toEqual(b);
  expect(mock).not.toHaveBeenCalled();
});
test("readiness reports the latest observed steering evidence", async () => {
  connectClient();
  fakeTelegram();
  const agent = store.history.createAgent(binding()),
    b = await withConnection(agent.agentId);
  const { conversationId } = store.history.createConversation(agent.agentId);
  const { turn } = store.turns.submit(conversationId, crypto.randomUUID(), "test", (daemonId) => ({
    daemonId,
    generation: 1,
    instanceId: crypto.randomUUID(),
  }));
  db.prepare("INSERT INTO telegramSteering VALUES(?,1)").run(turn.turnId);
  expect((await client.checkConnection(agent.agentId, b.botId)).results.at(-1)?.status).toBe(
    "ready",
  );
});
import { normalize } from "./telegram/normalize";
test("Telegram detection binds one actual sender or location to the displayed revision", async () => {
  connectClient();
  fakeTelegram();
  await verifyPublished(["startDiscovery", "getDiscovery", "cancelDiscovery"]);
  const { agentId } = store.history.createAgent(binding());
  const b = await withConnection(agentId);
  const id = b.botId;
  for (const kind of ["user", "group", "topic"] as const) {
    const bot = await client.getBot(id),
      revision = bot.revision;
    const d = await client.startDiscovery(agentId, id, kind, revision);
    const text = d.command;
    for (const sender of [12, 13]) {
      const m = normalize(
        {
          message_id: 7,
          date: 1,
          chat:
            kind === "user"
              ? { id: sender, type: "private" }
              : { id: -sender, type: "supergroup", is_forum: true },
          ...(kind === "topic" && { message_thread_id: 8, is_topic_message: true }),
          from: { id: sender, is_bot: false },
          text,
          entities: [{ type: "bot_command", offset: 0, length: text.indexOf(" ") }],
        },
        bot.identity,
      )!;
      store.bots.discovery.observe(store.bots.get(id), m);
    }
    const found = await client.getDiscovery(agentId, id, d.id);
    expect(JSON.stringify(found)).not.toContain(text.split(" ")[1]);
    expect(found.candidate?.id).toBe(kind === "user" ? "12" : "-12");
    const settings = (await client.getConnection(agentId, id)).settings;
    if (kind === "user") settings.private.users = ["12"];
    if (kind === "group")
      settings.groups.push({
        chatId: "-12",
        topicScope: "selected",
        topics: [],
        audience: { kind: "selected", users: [] },
        response: "addressed",
      });
    if (kind === "topic") settings.groups[0].topics.push({ topicId: "8" });
    const edit = {
      revision,
      discoveryId: d.id,
      settings,
    };
    await expect(
      client.editConnection(agentId, id, { ...edit, settings: defaults() }),
    ).rejects.toMatchObject({
      code: "telegram_discovery_invalid",
    });
    await client.editConnection(agentId, id, edit);
    await expect(client.editConnection(agentId, id, edit)).rejects.toMatchObject({
      code: "telegram_discovery_invalid",
    });
  }
  const d = await client.startDiscovery(agentId, id, "topic", 5);
  await client.cancelDiscovery(agentId, id, d.id);
  expect((await client.getDiscovery(agentId, id, d.id)).state).toBe("cancelled");
  const e = await client.startDiscovery(agentId, id, "user", 5);
  db.prepare("UPDATE telegramDiscoveries SET expires=? WHERE id=?").run(now, e.id);
  expect((await client.getDiscovery(agentId, id, e.id)).state).toBe("expired");
  expect(store.history.conversations()).toEqual([]);
});
test("known request IDs never bypass the Telegram source boundary", async () => {
  const { connect, id, target, input, send } = live();
  connect();
  await failure(
    await write("conversations", {
      agentId: store.history.conversation(id).agentId,
      source: "telegram",
    }),
    400,
    "invalid_request",
  );
  await failure(await write(target, { ...input, senderId: "42" }), 400, "invalid_request");
  expect((await write(target, input)).status).toBe(202);
  db.exec("UPDATE conversations SET source='telegram'");
  await failure(await write(target, input), 409, "source_read_only");
  await failure(await write("conversations/" + id + "/queue", input), 409, "source_read_only");
  await failure(
    await write("conversations/" + id + "/messages", { text: "demo" }),
    409,
    "source_read_only",
  );
  expect(send).toHaveBeenCalledOnce();
});
test("scoped Telegram audit and committed cursor changes preserve strict conversation shapes", async () => {
  connectClient();
  const mock = fakeTelegram();
  await verifyPublished(["telegramAudit"]);
  const { id, connect, agent } = live();
  connect();
  await expect(client.telegramAudit(id)).rejects.toMatchObject({ code: "conversation_not_found" });
  const b = await withConnection(agent.agentId);
  await client.editConnection(agent.agentId, b.botId, {
    revision: 2,
    enabled: true,
    settings: { ...defaults(), private: { enabled: true, users: ["12"] } },
  });
  expect((await client.getBot(b.botId)).status).toBe("connecting");
  const message = {
    date: 1,
    message_id: 7,
    chat: { type: "private", id: 12 },
    from: { is_bot: false, id: 12 },
    text: "Hello",
  };
  const incoming = normalize(message, b.identity)!;
  const chat = store.routes.receive(b.botId, incoming, sessions)!.conversationId!;
  const cursor = store.history.cursor(chat);
  store.routes.receive(b.botId, { ...incoming, messageId: "8" }, sessions);
  store.routes.receive(b.botId, { ...incoming, senderId: "13", text: "denied" }, sessions);
  expect(store.history.cursor(chat)).toBeGreaterThan(cursor);
  expect((await client.getConversation(chat)).canSend).toBe(false);
  const value = await client.telegramAudit(chat);
  expect(value.inputs.map((i) => i.disposition)).toEqual(["started", "queued"]);
  expect(value.inputs[0].senderId).toBe("12");
  expect(JSON.stringify(value)).not.toMatch(/denied|100:example/);
  const turn = store.routes.active(chat)!;
  const owner = store.turns.identity(turn);
  const session = { bindingId: crypto.randomUUID(), sessionId: "session" };
  const bot = store.bots.get(b.botId);
  const drain = () => store.outbox.drain(bot, new AbortController().signal);
  store.turns.apply({ owner, sequence: 1, event: { kind: "ready", session } });
  store.turns.apply({ owner, sequence: 2, event: { kind: "text", text: "partial" } });
  mock.mockImplementation(async () => Response.json({ ok: true, result: { message_id: 42 } }));
  await drain();
  store.turns.apply({ owner, sequence: 3, event: { kind: "text", text: " reply" } });
  store.turns.apply({
    owner,
    sequence: 4,
    event: { kind: "tool", tool: { toolCallId: "private", title: "secret" } },
  });
  mock
    .mockImplementationOnce(async () => Response.json({ ok: true, result: { message_id: 42 } }))
    .mockRejectedValueOnce(Error("private failure"));
  await drain();
  const requestId = turn.requestId;
  const current = await client.telegramAudit(chat);
  expect(current.deliveries).toEqual([
    { kind: "answer", requestId, state: "sent", messageId: "42", diagnostic: null },
    {
      kind: "tools",
      requestId,
      state: "unknown",
      messageId: null,
      diagnostic: "Delivery unconfirmed. Verify in Telegram.",
    },
  ]);
  expect(store.routes.active(chat)?.state).toBe("running");
});

test("readiness separates empty bots and shared group scopes without duplicate reads", async () => {
  connectClient();
  const mock = fakeTelegram();
  const { botId } = await client.createBot("100:example");
  expect((await client.checkBot(botId)).results.map((r) => r.checkId)).toEqual([
    "identity",
    "polling",
    "private_topics",
  ]);
  const agents = [
    store.history.createAgent(binding()).agentId,
    store.history.createAgent(binding()).agentId,
  ];
  for (const [i, agentId] of agents.entries()) {
    await client.createConnection(agentId, botId, 1 + i * 2);
    await client.editConnection(agentId, botId, {
      revision: 2 + i * 2,
      settings: {
        ...defaults(),
        groups: [
          {
            chatId: "-5",
            topicScope: i ? "selected" : "all",
            topics: i ? [{ topicId: "general", busy: "queue" }] : [],
            response: i ? "addressed" : "all",
            audience: { kind: "everyone" },
          },
        ],
      },
    });
  }
  expect((await client.checkBot(botId)).results).toHaveLength(3);
  for (const [i, agentId] of agents.entries()) {
    mock.mockClear();
    for (const result of [
      { is_bot: true, id: 100, username: "bot", can_read_all_group_messages: false },
      { url: "" },
      { status: "member" },
      {},
    ])
      mock.mockResolvedValueOnce(Response.json({ ok: true, result }));
    const report = await client.checkConnection(agentId, botId);
    expect(mock).toHaveBeenCalledTimes(4);
    expect(report.results.filter((r) => r.checkId === "group_delivery")).toMatchObject([
      { agentId, scope: i ? "-5/general" : "-5/all", status: i ? "ready" : "warning" },
    ]);
    expect(report.results.every((r) => !r.agentId || r.agentId === agentId)).toBe(true);
  }
  const d = await client.startDiscovery(agents[0], botId, "topic", 5);
  expect(d).toMatchObject({ agentId: agents[0], botId });
  await expect(client.getDiscovery(agents[1], botId, d.id)).rejects.toMatchObject({
    code: "telegram_discovery_invalid",
  });
  await expect(client.cancelDiscovery(agents[1], botId, d.id)).rejects.toMatchObject({
    code: "telegram_discovery_invalid",
  });
  expect((await client.getDiscovery(agents[0], botId, d.id)).state).toBe("waiting");
  await client.editConnection(agents[1], botId, { revision: 5, enabled: true });
  expect((await client.getDiscovery(agents[0], botId, d.id)).state).toBe("cancelled");
});

test("published Telegram request examples use the current OpenAPI inputs", async () => {
  const { readFileSync } = await import("node:fs");
  const section = readFileSync(
    new URL("../../../public-docs/management-api.md", import.meta.url),
    "utf8",
  )
    .split("## Manage Telegram bots")[1]
    .split("## Inspect Telegram conversations")[0];
  const bodies = Array.from(section.matchAll(/```json\n([\s\S]*?)\n```/g), (match) =>
    JSON.parse(match[1]),
  );
  const { createBot, createConnection, startDiscovery, editConnection, editBot } = resources;
  const routes = [
    createBot,
    resources.setManagementMode,
    resources.startManagedRequest,
    resources.confirmManagedRequest,
    resources.startDirectoryDiscovery,
    resources.confirmDirectoryDiscovery,
    createConnection,
    editConnection,
    startDiscovery,
    editConnection,
    editConnection,
    editBot,
    resources.rotateManagedToken,
    resources.rotateManagedToken,
    resources.setManagementMode,
    editConnection,
  ];
  for (const route of [
    createBot,
    resources.getBotManagement,
    resources.setManagementMode,
    resources.startManagedRequest,
    resources.getManagedRequest,
    resources.confirmManagedRequest,
    resources.rotateManagedToken,
    createConnection,
    startDiscovery,
    resources.startDirectoryDiscovery,
    resources.confirmDirectoryDiscovery,
    resources.getDirectory,
    resources.getDirectoryDiscovery,
    resources.checkConnection,
    resources.checkBot,
    resources.getAssignments,
    resources.deleteConnection,
  ])
    expect(section).toContain(route.path);
  expect(bodies).toHaveLength(routes.length);
  routes.forEach((route, i) => expect(route.input.parse(bodies[i])).toEqual(bodies[i]));
});

test("directory API uses only observed identities and keeps the connection API independent", async () => {
  connectClient();
  fakeTelegram();
  await verifyPublished([
    "getDirectory",
    "startDirectoryDiscovery",
    "getDirectoryDiscovery",
    "cancelDirectoryDiscovery",
    "confirmDirectoryDiscovery",
  ]);
  const { botId, revision } = await client.createBot("100:example");
  const path = "gateways/telegram/directory/bots/" + botId + "/discoveries";
  const list = await fetch(resources.getDirectory.path);
  expect(list.headers.get("cache-control")).toBe("no-store");
  expect(await list.json()).toEqual({ users: [], groups: [] });
  const spec = await (await fetch("/api/v1/openapi.json")).json();
  expect(
    spec.paths[resources.startDirectoryDiscovery.path].post.responses[409].description,
  ).toContain("telegram_bot_changed");
  expect(
    spec.paths[resources.confirmDirectoryDiscovery.path].post.responses[409].description,
  ).toContain("telegram_discovery_invalid");
  for (const body of [
    { kind: "group", chatId: "-1" },
    { kind: "topic", chatId: "5" },
    { kind: "user", agentId: crypto.randomUUID() },
    { kind: "person" },
  ])
    await failure(await write(path, { revision, ...body }), 400, "invalid_request");
  await failure(await write(path, { kind: "user", revision: 2 }), 409, "telegram_bot_changed");
  await expect(
    client.startDirectoryDiscovery(crypto.randomUUID(), { kind: "user", revision }),
  ).rejects.toMatchObject({ code: "telegram_bot_not_found" });
  const cancelled = await client.startDirectoryDiscovery(botId, { kind: "group", revision });
  await client.cancelDirectoryDiscovery(botId, cancelled.id);
  await expect(
    client.confirmDirectoryDiscovery(botId, cancelled.id, revision),
  ).rejects.toMatchObject({ code: "telegram_discovery_invalid" });
  for (const kind of ["user", "group", "topic"] as const) {
    const c = await client.startDirectoryDiscovery(
      botId,
      kind === "topic" ? { kind, revision, chatId: "-12" } : { kind, revision },
    );
    expect(c.state).toBe("waiting");
    const text = c.command;
    const m = normalize(
      {
        message_id: 7,
        date: 1,
        chat:
          kind === "user"
            ? { id: 12, type: "private" }
            : { id: -12, type: "supergroup", is_forum: true, title: "Team" },
        from: { id: 12, first_name: "Anna", is_bot: false },
        text,
        entities: [{ type: "bot_command", offset: 0, length: text.indexOf(" ") }],
      },
      store.bots.get(botId).identity,
    )!;
    store.bots.discovery.observe(store.bots.get(botId), m);
    const match = await client.getDirectoryDiscovery(botId, c.id);
    expect(JSON.stringify(match)).not.toContain(text.split(" ")[1]);
    const confirm = path + "/" + c.id + "/confirm";
    await failure(await write(confirm, { revision, name: "Other" }), 400, "invalid_request");
    expect(await client.confirmDirectoryDiscovery(botId, c.id, revision)).toEqual(match.candidate);
    await failure(await write(confirm, { revision }), 409, "telegram_discovery_invalid");
  }
  const directory = {
    users: [{ userId: "12", name: "Anna" }],
    groups: [{ chatId: "-12", name: "Team", topics: [{ topicId: "general", name: "General" }] }],
  };
  expect(await client.getDirectory()).toEqual(directory);
  expect(await client.getBot(botId)).toMatchObject({
    revision,
    status: "idle",
    connectedAgentIds: [],
  });
  const { agentId } = store.history.createAgent(binding());
  const pair = await client.createConnection(agentId, botId, revision);
  const settings = { ...defaults(), private: { enabled: true, users: ["12", "99"] } };
  expect(
    await client.editConnection(agentId, botId, { revision: pair.revision, settings }),
  ).toMatchObject({ settings, enabled: false });
  expect(await client.getDirectory()).toEqual(directory);
  await client.deleteBot(botId);
  expect(await client.getDirectory()).toEqual(directory);
});

function managedTelegram(uncertain = false) {
  const transport = vi.fn<typeof fetch>(async (url) => {
    const path = url as string;
    const child = path.includes("bot200:");
    if (path.endsWith("replaceManagedBotToken")) {
      if (uncertain) {
        uncertain = false;
        throw Error(path);
      }
      return Response.json({ ok: true, result: "200:replaced_secret" });
    }
    return Response.json({
      ok: true,
      result: path.endsWith("getManagedBotToken")
        ? "200:child_secret"
        : {
            id: child ? 200 : 100,
            is_bot: true,
            username: child ? "child_bot" : "test_bot",
            can_manage_bots: !child,
          },
    });
  });
  store.bots.api = new TelegramApi(transport);
  return transport;
}
const managedInput = { revision: 2, name: "Child", username: "Child_Bot" };
const review = { revision: 2, telegramBotId: "200", creatorUserId: "55" };
const observed = {
  bot: { id: 200, is_bot: true, username: "child_bot", first_name: "Child" },
  user: { id: 55, is_bot: false, first_name: "Alex" },
};
async function readyManager() {
  const { botId } = await client.createBot("100:manager_secret");
  expect((await client.getBotManagement()).accounts[0]).toMatchObject({
    status: "off",
    managedBy: null,
  });
  expect(await client.setManagementMode(botId, 1, true)).toMatchObject({
    revision: 2,
    status: "connecting",
  });
  store.bots.managers.health(botId, null);
  return botId;
}
test("rejects manual PATCH on a nested manager until its parent is removed", async () => {
  connectClient();
  const api = managedTelegram();
  const manager = await readyManager();
  const { botId: id } = await client.createBot("200:child_secret");
  const { bots } = store;
  bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?,'10',0)").run(id, manager);
  bots.db.prepare("INSERT INTO telegramManagers VALUES(?,1,NULL)").run(id);
  const child = bots.insert("300:leaf", { ...bots.get(id).identity, id: "300" });
  bots.db.prepare("INSERT INTO telegramManagedBots VALUES(?,?,'11',0)").run(child.botId, id);
  const edit = { revision: 1, token: "200:manual" };
  const before = bots.row(id);
  api.mockClear();
  for (const diagnostic of [null, "Unavailable"]) {
    bots.managers.health(manager, diagnostic);
    await failure(
      await write("gateways/telegram/bots/" + id, edit, "PATCH"),
      409,
      "telegram_bot_managed",
    );
  }
  expect(api).not.toHaveBeenCalled();
  expect(bots.row(id)).toEqual(before);
  expect(await client.editBot(manager, { revision: 2, token: "100:manual" })).toMatchObject({
    revision: 3,
  });
  expect(bots.managers.entry(id).managedBy?.managerBotId).toBe(manager);
  await client.deleteBot(manager);
  expect(await client.editBot(id, edit)).toMatchObject({ revision: 2 });
  expect(bots.managers.entry(child.botId).managedBy?.managerBotId).toBe(id);
});

test("publishes scoped management requests and recovers a confirmed ID without credentials", async () => {
  connectClient();
  const api = managedTelegram();
  await verifyPublished([
    "getBotManagement",
    "setManagementMode",
    "startManagedRequest",
    "getManagedRequest",
    "cancelManagedRequest",
    "confirmManagedRequest",
  ]);
  const id = await readyManager(),
    root = "gateways/telegram/bots/" + id,
    collection = root + "/managed-bot-requests";
  await failure(
    await write(
      root + "/management-mode",
      { revision: 2, managerMode: false, token: "forbidden" },
      "PATCH",
    ),
    400,
    "invalid_request",
  );
  await failure(await write(collection, { ...managedInput, agentId: id }), 400, "invalid_request");
  await failure(await fetch("/api/v1/" + collection + "/bad"), 400, "invalid_request");
  await expect(
    client.startManagedRequest(id, { ...managedInput, revision: 1 }),
  ).rejects.toMatchObject({ code: "telegram_bot_changed" });
  const cancelled = await client.startManagedRequest(id, managedInput);
  expect(cancelled.creationUrl).toContain("/newbot/test_bot/Child_Bot");
  await expect(client.startManagedRequest(id, managedInput)).rejects.toMatchObject({
    code: "telegram_managed_request_conflict",
  });
  await client.cancelManagedRequest(id, cancelled.requestId);
  expect((await client.getManagedRequest(id, cancelled.requestId)).state).toBe("cancelled");
  await expect(client.cancelManagedRequest(id, cancelled.requestId)).rejects.toMatchObject({
    code: "telegram_managed_request_invalid",
  });
  const { requestId } = await client.startManagedRequest(id, managedInput);
  expect((await client.getBotManagement()).accounts[0].requestIds).toEqual([requestId]);
  store.bots.requests.observe(store.bots.get(id), observed);
  const match = await client.getManagedRequest(id, requestId);
  expect(match).toMatchObject({
    state: "matched",
    candidate: { creatorUserId: "55", telegramBotId: "200" },
  });
  expect(match).not.toHaveProperty("creationUrl");
  await failure(
    await write(collection + "/" + requestId + "/confirm", { ...review, creatorUserId: 55 }),
    400,
    "invalid_request",
  );
  const child = await client.confirmManagedRequest(id, requestId, review);
  const result = await client.getManagedRequest(id, requestId);
  expect(result).toMatchObject({
    registeredBotId: child.botId,
    state: "confirmed",
    candidate: null,
  });
  await expect(client.getManagedRequest(child.botId, requestId)).rejects.toMatchObject({
    code: "telegram_managed_request_not_found",
  });
  expect((await client.getBotManagement()).accounts[1].managedBy).toEqual({
    managerBotId: id,
    userChanged: false,
    reportedUserId: "55",
  });
  api.mockRejectedValueOnce(Error("100:manager_secret"));
  await expect(client.setManagementMode(id, 2, false)).rejects.toMatchObject({
    code: "telegram_unavailable",
  });
  const summary = await client.getBotManagement();
  expect(summary.accounts[0].status).toBe("error");
  expect(JSON.stringify([child, match, result, summary])).not.toContain("_secret");
});

test.each([true, false])(
  "publishes safe managed token operations with uncertainty=%s",
  async (uncertain) => {
    connectClient();
    const api = managedTelegram(uncertain);
    await verifyPublished(["rotateManagedToken", "editBot"]);
    const spec = await (await fetch("/api/v1/openapi.json")).json();
    const rotate = spec.paths[resources.rotateManagedToken.path].post;
    expect(rotate.responses[409].description).toContain("telegram_bot_changed");
    expect(rotate.responses[409].description).toContain("telegram_manager_unavailable");
    expect(spec.paths[resources.editBot.path].patch.responses[409].description).toContain(
      "telegram_bot_managed",
    );
    expect(rotate.requestBody.content["application/json"].schema).toMatchObject({
      additionalProperties: false,
      required: ["revision", "managerRevision"],
    });
    expect(rotate.responses[503].description).toContain("telegram_rotation_uncertain");
    expect(JSON.stringify(spec)).not.toMatch(
      /recover-token|recoverManagedToken|recoveryRequired|telegram_recovery_required|recover the current token|recover after/i,
    );
    const manager = await readyManager();
    const { requestId } = await client.startManagedRequest(manager, managedInput);
    store.bots.requests.observe(store.bots.get(manager), observed);
    const { botId: id } = await client.confirmManagedRequest(manager, requestId, review);
    const path = "gateways/telegram/bots/" + id + "/rotate-token";
    const body = { revision: 1, managerRevision: 2 };
    const before = store.bots.row(id);
    const calls = api.mock.calls.length;
    await failure(
      await write("gateways/telegram/bots/" + id + "/recover-token", body),
      404,
      "not_found",
    );
    expect(api).toHaveBeenCalledTimes(calls);
    expect(store.bots.row(id)).toEqual(before);
    await failure(await write(path, { ...body, token: "forbidden" }), 400, "invalid_request");
    await failure(await write(path, { ...body, managerRevision: 1 }), 409, "telegram_bot_changed");
    const responses: unknown[] = [];
    if (uncertain) {
      const lost = await write(path, body);
      responses.push(await lost.clone().json());
      await failure(lost, 503, "telegram_rotation_uncertain");
      await expect(client.rotateManagedToken(id, 1, 2)).rejects.toMatchObject({
        code: "telegram_bot_changed",
      });
    } else responses.push(await client.rotateManagedToken(id, 1, 2));
    await failure(await write(path, body), 409, "telegram_bot_changed");
    expect(
      api.mock.calls.filter(([url]) => (url as string).endsWith("replaceManagedBotToken")),
    ).toHaveLength(1);
    const summary = await client.getBotManagement();
    expect(summary.accounts[1].revision).toBe(2);
    for (const entry of summary.accounts) expect(entry).not.toHaveProperty("recoveryRequired");
    if (uncertain) {
      const [parent, child] = summary.accounts;
      const fresh = await client.rotateManagedToken(id, child.revision, parent.revision);
      expect(fresh.revision).toBe(3);
      responses.push(fresh);
      expect(
        api.mock.calls.filter(([url]) => (url as string).endsWith("replaceManagedBotToken")),
      ).toHaveLength(2);
    }
    expect(store.bots.token(id)).toBe("200:replaced_secret");
    expect(
      api.mock.calls.filter(([url]) => (url as string).endsWith("getManagedBotToken")),
    ).toHaveLength(1);
    const reader = (await fetch("/api/v1/events")).body!.getReader();
    const events = new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(
      JSON.stringify([events, responses, await client.listBots(), summary, spec]),
    ).not.toContain("_secret");
  },
);

import { Telegram as TelegramReader } from "./telegram/polling";

test("two stateless HTTP clients create a managed bot and admit only the separately authorized prompt", async () => {
  const managerUpdates: unknown[] = [],
    childUpdates: unknown[] = [];
  let enabled = false,
    token = "200:initial";
  const mutations: unknown[] = [];
  const transport = vi.fn<typeof fetch>(async (url, init) => {
    const path = url as string;
    const child = path.includes("bot200:");
    const method = path.split("/").at(-1);
    const body = JSON.parse(init?.body as string);
    function ok(result: unknown) {
      return Response.json({ ok: true, result });
    }
    switch (method) {
      case "getMe":
        return ok({
          id: child ? 200 : 100,
          is_bot: true,
          username: child ? "child_bot" : "test_bot",
          can_manage_bots: !child && enabled,
        });
      case "setMySettings":
        mutations.push(body);
        enabled = body.can_manage_bots;
        return ok(true);
      case "getWebhookInfo":
        return ok({ url: "" });
      case "getUpdates":
        return ok((child ? childUpdates : managerUpdates).splice(0));
      case "replaceManagedBotToken":
        mutations.push(body);
        token = "200:updated";
        return ok(token);
      case "getManagedBotToken":
        return ok(token);
      default:
        return ok(true);
    }
  });
  store.bots.api = new TelegramApi(transport);
  const telegram = new TelegramReader(store, sessions);
  const { agent, connect, send } = live();
  connect();
  const other = store.history.createAgent({ ...binding(), name: "Other" });
  // Use absolute URLs with no cookies for the second client. Observe writes via the dashboard client.
  const http = globalThis.fetch;
  async function second(path: string, method = "GET", input?: object, status = 200) {
    const res = await http(base + "/api/v1/" + path, {
      method,
      credentials: "omit",
      ...(input && {
        body: JSON.stringify(input),
        headers: { "Content-Type": "application/json" },
      }),
    });
    expect(res.status).toBe(status);
    expect(res.headers.get("cache-control")).toBe("no-store");
    if (status !== 204) return res.json();
  }
  connectClient();
  try {
    const { botId } = await client.createBot("100:manager");
    const { revision } = await client.setManagementMode(botId, 1, true);
    await expect
      .poll(async () => (await client.getBotManagement()).accounts[0].status)
      .toBe("ready");
    const requested = await client.startManagedRequest(botId, { ...managedInput, revision });
    expect(requested.creationUrl).toContain("t.me/newbot/test_bot/");
    managerUpdates.push({ update_id: 1, managed_bot: observed });
    const bots = "gateways/telegram/bots/";
    const resource = bots + botId + "/managed-bot-requests/" + requested.requestId;
    await expect.poll(async () => (await second(resource)).state).toBe("matched");
    const match = await second(resource);
    expect(match).toEqual(await client.getManagedRequest(botId, requested.requestId));
    expect(match.candidate).toMatchObject({ telegramBotId: "200", creatorUserId: "55" });
    const child = await second(resource + "/confirm", "POST", review, 201);
    expect(child).toMatchObject({ status: "idle", connectedAgentIds: [], revision: 1 });
    expect(await client.getBot(child.botId)).toEqual(child);
    const pairs = "agents/" + agent.agentId + "/telegram/connections";
    const pair = await second(pairs, "POST", { botId: child.botId, revision: 1 }, 201);
    expect(pair).toMatchObject({ enabled: false, settings: defaults() });
    const settings = { ...defaults(), private: { enabled: true, users: ["12"] } };
    const path = pairs + "/" + child.botId;
    await second(path, "PATCH", { revision: 2, settings });
    expect(await client.getConnection(agent.agentId, child.botId)).toMatchObject({
      revision: 3,
      enabled: false,
      settings,
    });
    expect(await client.listConnections(other.agentId)).toEqual({ connections: [] });
    const prompt = (id: number, user: number, date: number) => ({
      update_id: id,
      message: {
        date,
        message_id: id,
        text: "hello",
        from: { id: user, is_bot: false },
        chat: { id: user, type: "private" },
      },
    });
    childUpdates.push(
      prompt(10, 12, now / 1000 - 1),
      prompt(11, 55, now / 1000),
      prompt(12, 12, now / 1000),
    );
    expect(send).not.toHaveBeenCalled();
    await second(path, "PATCH", { revision: 3, enabled: true });
    await expect.poll(() => store.bots.row(child.botId).offset).toBe(13);
    expect(send.mock.calls.filter(([cmd]) => cmd.method === "sessions.start")).toHaveLength(1);
    expect(store.history.conversations().filter((c) => c.source === "telegram")).toMatchObject([
      { agentId: agent.agentId },
    ]);
    expect((await client.getConnection(agent.agentId, child.botId)).enabled).toBe(true);
    const changed = await second(bots + child.botId + "/rotate-token", "POST", {
      revision: 4,
      managerRevision: revision,
    });
    expect((await client.getBot(child.botId)).revision).toBe(changed.revision);
    expect(store.bots.token(child.botId)).toBe("200:updated");
    await second(bots + child.botId, "DELETE", undefined, 204);
    expect((await client.listBots()).bots.map((b) => b.botId)).toEqual([botId]);
    await second(bots + botId + "/management-mode", "PATCH", { revision, managerMode: false });
    expect((await client.getBotManagement()).accounts[0].status).toBe("off");
    expect(mutations).toEqual([
      { can_manage_bots: true },
      { user_id: 200 },
      { can_manage_bots: false },
    ]);
  } finally {
    telegram.close();
  }
});

test("built-in paths decode once, remain literal in JSON and reject edits before dispatch", async () => {
  const { daemonId } = store.create("Studio");
  const path = "/api/v1/daemons/" + daemonId + "/runtimes";
  const original = globalThis.fetch;
  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((p, init) =>
      original(typeof p === "string" && p.startsWith("/") ? base + p : p, init),
    );
  const pi = {
    ...checked,
    runtimeId: "builtin:pi",
    check: { ...checked.check, instructionModes: ["append", "replace"] as ["append", "replace"] },
  };
  remote.mockResolvedValue(pi);
  await expect(
    client.runtimes(daemonId, "runtimes.check", { runtimeId: pi.runtimeId }),
  ).resolves.toEqual(pi);
  expect(spy.mock.calls[0][0]).toBe(path + "/builtin%3Api/check");
  const query = "?revision=" + revision;
  const headers = { "Content-Type": "application/json" };
  for (const id of ["builtin:pi", "builtin%3Api"]) {
    const res = await fetch(path + "/" + id + "/check", { method: "POST" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(pi);
    expect(remote).toHaveBeenLastCalledWith(daemonId, "runtimes.check", {
      runtimeId: "builtin:pi",
    });
  }
  remote.mockClear();
  await failure(
    await fetch(path + query, {
      method: "POST",
      headers,
      body: JSON.stringify({ runtimeId: pi.runtimeId, selection }),
    }),
    409,
    "runtime_read_only",
  );
  for (const id of [
    "builtin:pi",
    "builtin%3Api",
    "builtin%3",
    "builtin%253Api",
    "work%2Fmore",
    "work%5Cmore",
    "builtin:other",
    "Bad",
    "%00",
  ]) {
    const builtin = id === "builtin:pi" || id === "builtin%3Api";
    for (const method of ["DELETE", "PUT", "POST"]) {
      if (method === "POST" && builtin) continue;
      const res = await fetch(path + "/" + id + (method === "POST" ? "/check" : query), {
        method,
        headers,
        body: method === "PUT" ? JSON.stringify({ selection }) : undefined,
      });
      await failure(res, builtin ? 409 : 400, builtin ? "runtime_read_only" : "invalid_request");
    }
  }
  expect(remote).not.toHaveBeenCalled();
  remote.mockResolvedValue({ ...checked, runtimeId: "pi" });
  expect((await client.runtimes(daemonId, "runtimes.check", { runtimeId: "pi" })).runtimeId).toBe(
    "pi",
  );
  const doc = await (await fetch("/api/v1/openapi.json")).json();
  expect(JSON.stringify(doc.paths[runtimeApi["runtimes.check"].path].post.parameters)).toContain(
    "builtin:pi",
  );
  expect(
    JSON.stringify(doc.paths[runtimeApi["runtimes.remove"].path].delete.responses[409]),
  ).toContain("runtime_read_only");
});

const studio = {
  name: "Studio",
  baseUrl: "https://example.org/v1",
  auth: { mode: "custom" as const, name: "X-Model-Key", prefix: "Token " },
  headers: [{ name: "Authorization", value: "Bearer proxy-sentinel" }],
};
test("published provider and named key operations protect proxy and model credentials", async () => {
  connectClient();
  await verifyPublished([
    "listProviders",
    "getProvider",
    "createProvider",
    "updateProvider",
    "deleteProvider",
    "listProviderModels",
    "listProviderKeys",
    "getProviderKey",
    "createProviderKey",
    "updateProviderKey",
    "deleteProviderKey",
  ]);
  const { providerId: id } = await client.createProvider(studio);
  const path = "/api/v1/providers/" + id;
  const key = await client.createProviderKey(id, { name: "Work", secret: "key-sentinel" });
  const k = key.keyId;
  expect(await client.getProviderKey(id, k)).toEqual(key);
  expect(
    (await client.updateProviderKey(id, k, { name: "Two", secret: "rotated-sentinel" })).keyId,
  ).toBe(k);
  expect((await client.listProviderKeys(id)).keys).toEqual([{ ...key, name: "Two" }]);
  for (const suffix of ["", "/keys", "/keys/" + k]) {
    const response = await fetch(path + suffix);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).not.toContain("sentinel");
    await failure(
      await fetch(path + suffix, {
        method: "DELETE",
        headers: { origin: "https://foreign.example" },
      }),
      403,
      "forbidden",
    );
  }
  const renamed = await client.updateProvider(id, {
    name: "Demo",
    headers: [{ name: "authorization" }],
  });
  expect(renamed.headers).toEqual([{ name: "authorization", hasValue: true }]);
  expect((await client.listProviders()).providers).toEqual([renamed]);
  const selection = { providerId: id, keyId: k, model: "chat" };
  expect(store.providers.resolve(selection)).toMatchObject({
    key: "rotated-sentinel",
    headers: [{ value: "Bearer proxy-sentinel" }],
  });
  const baseUrl = "http://localhost:9000/v1";
  await failure(
    await write("providers/" + id, { baseUrl }, "PATCH"),
    409,
    "provider_reentry_required",
  );
  expect(await client.getProvider(id)).toEqual(renamed);
  await client.updateProvider(id, {
    baseUrl,
    headers: [{ name: "Authorization", value: "new-proxy" }],
    replacements: [{ keyId: k, secret: "new-model-key" }],
  });
  expect(store.providers.resolve(selection)).toMatchObject({
    baseUrl,
    key: "new-model-key",
    headers: [{ value: "new-proxy" }],
  });
  await client.deleteProviderKey(id, k);
  await failure(await fetch(path + "/keys/" + k), 404, "provider_key_not_found");
  await client.deleteProvider(id);
  await failure(await fetch(path), 404, "provider_not_found");
});
test("unsafe provider edits are atomic, including generated header collisions", async () => {
  connectClient();
  const provider = await client.createProvider(studio);
  for (const edit of [
    ...["https://a:b@host/v1", "file:///tmp", "https://host?key=s", "https://host#tag"].map(
      (baseUrl) => ({ baseUrl }),
    ),
    { auth: { mode: "bearer" } },
    { headers: [...studio.headers, { name: "AUTHORIZATION", value: "other" }] },
    ...["Host", "X-model-key", "Bad Header", "Content-Length", "Connection"].map((name) => ({
      headers: [{ name, value: "bad" }],
    })),
    { headers: [{ name: "X-Proxy", value: "two\r\nlines" }] },
  ]) {
    await failure(
      await write("providers/" + provider.providerId, edit, "PATCH"),
      400,
      "invalid_request",
    );
    expect(await client.getProvider(provider.providerId)).toEqual(provider);
  }
});
test("Pi binding validates references and freezes only the environment across model edits", async () => {
  connectClient();
  const { daemonId } = binding();
  const { providerId } = await client.createProvider(studio);
  const keys = await Promise.all(
    ["Work", "Personal"].map((name) =>
      client.createProviderKey(providerId, { name, secret: name + "-sentinel" }),
    ),
  );
  const local = await client.createProvider({
    name: "Local",
    baseUrl: "http://localhost/v1",
    auth: { mode: "none" },
  });
  const pi = {
    runtimeId: "builtin:pi" as const,
    builtin: true as const,
  };
  remote.mockResolvedValue({
    revision,
    runtimes: [
      pi,
      {
        runtimeId: "pi",
        command: "external",
        lastCheck: { status: "passed", instructionModes: ["append"] },
      },
    ],
  });
  const modelSelection = { providerId, keyId: keys[0].keyId, model: "chat" };
  const data = {
    name: "Assistant",
    daemonId,
    runtimeId: pi.runtimeId,
    modelSelection,
    instructions: { mode: "append" as const, text: "Line 1\n" + "界".repeat(5000) },
  };
  const a = await client.createAgent(data);
  expect(a.workspace).toBe("scratch");
  expect(await client.getAgent(a.agentId)).toEqual(a);
  const b = await client.createAgent({ ...data, name: "Second" });
  expect(b.workspace).toBe("scratch");
  const chat = store.history.createConversation(a.agentId);
  const second = { ...modelSelection, keyId: keys[1].keyId, model: "next" };
  const edited = await client.editAgent(a.agentId, { modelSelection: second });
  expect(edited).toMatchObject({
    modelSelection: second,
    environmentRevision: 1,
    writableChatCount: 1,
    instructions: data.instructions,
  });
  const path = "providers/" + providerId;
  for (const resource of [path, ...keys.map((k) => path + "/keys/" + k.keyId)])
    await failure(await fetch("/api/v1/" + resource, { method: "DELETE" }), 409, "provider_in_use");
  await failure(await write(path, { auth: { mode: "none" } }, "PATCH"), 409, "provider_in_use");
  const external = { daemonId, runtimeId: "pi", workspace: "/app" };
  for (const edit of [
    { modelSelection: { ...second, keyId: null } },
    { modelSelection: { ...second, keyId: crypto.randomUUID() } },
    { modelSelection: { ...second, providerId: crypto.randomUUID() } },
    { modelSelection: { ...second, providerId: local.providerId } },
    { modelSelection: { ...second, model: " " } },
    data,
    { ...external, modelSelection },
    { ...external, instructions: { text: "test", mode: "replace" } },
    { instructions: { mode: "append", text: "   " } },
  ]) {
    await failure(
      await write("agents/" + a.agentId, { name: "Fail", ...edit }, "PATCH"),
      400,
      "invalid_request",
    );
    expect(await client.getAgent(a.agentId)).toEqual(edited);
  }
  const noKey = { providerId: local.providerId, keyId: null, model: "local" };
  expect(
    (await client.editAgent(a.agentId, { modelSelection: noKey, instructions: null })).instructions,
  ).toBeUndefined();
  expect(store.history.conversation(chat.conversationId).canSend).toBe(true);
  const moved = await client.editAgent(a.agentId, external);
  expect(moved.modelSelection).toBeUndefined();
  expect(moved.environmentRevision).toBe(2);
  expect(store.history.conversation(chat.conversationId).canSend).toBe(false);
  await failure(
    await write("agents/" + a.agentId, { modelSelection }, "PATCH"),
    400,
    "invalid_request",
  );
  expect(JSON.stringify(await client.listAgents())).not.toContain("sentinel");
});

test("model lookup resolves only the selected credentials before an agent exists", async () => {
  connectClient();
  const log = vi.spyOn(console, "log");
  const errors = vi.spyOn(console, "error");
  const { daemonId } = binding();
  const { providerId } = await client.createProvider(studio);
  const { keyId } = await client.createProviderKey(providerId, {
    name: "Work",
    secret: "key-sentinel",
  });
  const settings: unknown[] = [];
  listModels.mockImplementation(async (id, resolve) => {
    expect(id).toBe(daemonId);
    const value = resolve();
    settings.push(value);
    return {
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      result: { models: value.key ? ["team/chat"] : [] },
    };
  });
  const result = await write("providers/" + providerId + "/models", { daemonId, keyId });
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toEqual({ models: ["team/chat"] });
  await client.updateProviderKey(providerId, keyId, { secret: "updated-sentinel" });
  expect(await client.listProviderModels(providerId, { daemonId, keyId })).toEqual({
    models: ["team/chat"],
  });
  const local = await client.createProvider({ ...studio, auth: { mode: "none" } });
  expect(await client.listProviderModels(local.providerId, { daemonId, keyId: null })).toEqual({
    models: [],
  });
  const { baseUrl, headers, auth } = studio;
  expect(settings).toEqual([
    { baseUrl, headers, auth, key: "key-sentinel" },
    { baseUrl, headers, auth, key: "updated-sentinel" },
    { baseUrl, headers, auth: { mode: "none" }, key: null },
  ]);
  expect(remote).not.toHaveBeenCalled();
  expect(await client.listAgents()).toEqual({ agents: [] });
  expect(
    JSON.stringify([
      log.mock.calls,
      errors.mock.calls,
      db.prepare("SELECT * FROM providers").all(),
      db.prepare("SELECT * FROM providerKeys").all(),
    ]),
  ).not.toMatch(/sentinel|team\/chat/);
});

test("rejects foreign origins, invalid references, overrides and unavailable registrations safely", async () => {
  connectClient();
  const { daemonId } = binding();
  const { providerId } = await client.createProvider(studio);
  const other = await client.createProvider(studio);
  const { keyId } = await client.createProviderKey(providerId, {
    name: "Work",
    secret: "key-sentinel",
  });
  const path = "providers/" + providerId + "/models";
  const body = { daemonId, keyId };
  await failure(
    await fetch("/api/v1/" + path, {
      method: "POST",
      headers: { origin: "https://other.example", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    403,
    "forbidden",
  );
  for (const invalid of [
    { daemonId },
    { keyId },
    { ...body, keyId: null },
    { ...body, baseUrl: "https://other.example" },
    { ...body, headers: [] },
    { ...body, key: "secret" },
  ])
    await failure(await write(path, invalid), 400, "invalid_request");
  await failure(
    await write(path, { ...body, daemonId: crypto.randomUUID() }),
    404,
    "daemon_not_found",
  );
  await failure(
    await write("providers/" + crypto.randomUUID() + "/models", body),
    404,
    "provider_not_found",
  );
  await failure(
    await write("providers/" + other.providerId + "/models", body),
    404,
    "provider_key_not_found",
  );
  await failure(
    await write(path, { ...body, keyId: crypto.randomUUID() }),
    404,
    "provider_key_not_found",
  );
  expect(listModels).not.toHaveBeenCalled();
  const lookup = vi.spyOn(store.providers, "lookup");
  for (const code of ["unsupported_daemon", "daemon_unavailable"] as const) {
    listModels.mockRejectedValueOnce(new RuntimeError(code));
    await failure(await write(path, body), 503, code);
  }
  expect(lookup).not.toHaveBeenCalled();
  const api = await (await fetch("/api/v1/openapi.json")).json();
  const responses = api.paths[resources.listProviderModels.path].post.responses;
  for (const code of ["provider_auth_failed", "provider_models_unavailable", "timeout"] as const) {
    listModels.mockResolvedValueOnce({
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      error: { code: -32011, message: "Model lookup failed.", data: code },
    });
    const response = await write(path, body);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(responses[response.status].description).toContain(code);
    expect(await response.clone().text()).not.toContain("sentinel");
    await failure(response, code === "timeout" ? 504 : 502, code);
  }
});

test("manages MCP servers, discovery and independent grants with the published HTTP contract", async () => {
  const f = await mcpFixture();
  try {
    const network = connectClient();
    await verifyPublished([
      "listMcpServers",
      "getMcpServer",
      "createMcpServer",
      "editMcpServer",
      "deleteMcpServer",
      "checkMcpServer",
      "refreshMcpTools",
      "getMcpTools",
      "listMcpConnections",
      "connectMcp",
      "getMcpConnection",
      "editMcpConnection",
      "disconnectMcp",
    ]);
    const { agentId } = store.history.createAgent(binding());
    const path = resources.listMcpServers.path;
    await failure(
      await fetch(path, { headers: { origin: "https://other.example" } }),
      403,
      "forbidden",
    );
    expect(
      await new Promise((resolve, reject) =>
        request(base + path, { headers: { host: "other.example" } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
          .on("error", reject)
          .end(),
      ),
    ).toBe(403);
    await failure(
      await write("integrations/mcp/servers", { ...f.settings, auth: "oauth" }),
      400,
      "invalid_request",
    );
    const saved = await client.createMcpServer(f.settings),
      id = saved.serverId;
    expect(await client.getMcpServer(id)).toEqual(saved);
    expect(await client.listMcpServers()).toEqual({ servers: [saved] });
    const renamed = await client.editMcpServer(id, { revision: saved.revision, name: "Tasks 2" });
    await expect(client.deleteMcpServer(id, saved.revision)).rejects.toMatchObject({
      code: "mcp_conflict",
    });
    const checked = await client.checkMcpServer(id, renamed.revision);
    expect((await client.getMcpTools(id)).freshness).toBe("unloaded");
    const published = await client.refreshMcpTools(id, checked.revision);
    expect(await client.getMcpTools(id)).toMatchObject({ tools: [readTool], freshness: "current" });
    const create = {
      serverId: id,
      serverRevision: published.revision,
      catalogRevision: published.catalogRevision,
      access: [],
    };
    const link = await client.connectMcp(agentId, create);
    await expect(client.connectMcp(agentId, create)).rejects.toMatchObject({
      code: "mcp_conflict",
    });
    expect(await client.getMcpConnection(agentId, id)).toEqual(link);
    const { serverRevision, catalogRevision, revision } = link;
    const updated = await client.editMcpConnection(agentId, id, {
      revision,
      serverRevision,
      catalogRevision,
      access: [{ name: "read", level: "ask" }],
    });
    expect(await client.listMcpConnections(agentId)).toEqual({ connections: [updated] });
    await expect(client.disconnectMcp(agentId, id, revision)).rejects.toMatchObject({
      code: "mcp_conflict",
    });
    await client.disconnectMcp(agentId, id, updated.revision);
    await expect(client.getMcpConnection(agentId, id)).rejects.toMatchObject({
      code: "mcp_connection_not_found",
    });
    const current = () => store.mcp.get(id).revision;
    f.status = 403;
    await expect(client.refreshMcpTools(id, current())).rejects.toMatchObject({
      code: "mcp_auth_failed",
    });
    expect((await client.getMcpTools(id)).freshness).toBe("stale");
    unlinkSync(join(dir, "mcp.key"));
    const count = f.requests.length;
    await expect(client.checkMcpServer(id, current())).rejects.toMatchObject({
      code: "mcp_key_unavailable",
    });
    expect(f.requests).toHaveLength(count);
    await failure(await fetch(path + "/" + id, { method: "DELETE" }), 400, "invalid_request");
    await client.deleteMcpServer(id, current());
    await expect(client.getMcpServer(id)).rejects.toMatchObject({ code: "mcp_server_not_found" });
    for (const result of network.mock.results) {
      const response = (await result.value) as Response;
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    expect(JSON.stringify([saved, renamed, checked, published, link, updated])).not.toMatch(
      /private-|KEY-literal/,
    );
  } finally {
    f.close();
  }
});

test("Debug validates management access, publishes SSE examples and exposes no unavailable configuration", async () => {
  const { agent, id, connect, peer } = live();
  const path = (key: string) =>
    base + resources.conversationDebug.path.replace("{conversationId}", key);
  await failure(await fetch(path("bad")), 400, "invalid_request");
  await failure(await fetch(path(id) + "?cursor=5"), 400, "invalid_request");
  await failure(await fetch(path(crypto.randomUUID())), 404, "conversation_not_found");
  await failure(
    await fetch(path(id), { headers: { origin: "http://other.example" } }),
    403,
    "forbidden",
  );
  for (const [headers, status] of [
    [{ "content-length": "1" }, 400],
    [{ host: "bad.example" }, 403],
  ] as const) {
    await expect(
      new Promise((resolve, reject) =>
        request(path(id), { headers }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
          .on("error", reject)
          .end("x"),
      ),
    ).resolves.toBe(status);
  }
  const route = resources.conversationDebug;
  const doc = (await (await fetch(base + "/api/v1/openapi.json")).json()).paths[route.path].get;
  const stream = doc.responses[200].content["text/event-stream"];
  for (const option of route.result.options)
    expect(stream["x-event-data-schema"][option.shape.type.value]).toEqual(z.toJSONSchema(option));
  for (const part of stream.example.trim().split("\n\n")) {
    const [event, data] = part.split("\n");
    expect(event).toBe("event: " + route.result.parse(JSON.parse(data.slice(6))).type);
  }
  for (const reason of ["daemon_unavailable", "unsupported_daemon", "binding_closed"]) {
    if (reason === "unsupported_daemon") connect();
    if (reason === "binding_closed")
      store.history.editAgent(agent, {
        daemonId: agent.daemonId,
        runtimeId: agent.runtimeId,
        workspace: "/other",
      });
    const res = await fetch(path(id));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    const value = await res.text();
    expect(value).not.toContain("context");
    expect(route.result.parse(JSON.parse(value.split("data: ")[1]))).toMatchObject({
      conversationId: id,
      status: "unavailable",
      reason,
    });
  }
  expect(peer.send).not.toHaveBeenCalled();
});
