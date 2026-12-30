import {
  runtimeRequest,
  RuntimeError,
  runtimeFailures,
  type RuntimeCode,
} from "@agent-gateway/protocol";
import type { RemoteCall } from "./remote";
import { runtimeApi, runtimeMethods, needsRevision } from "./contract";
import { once } from "node:events";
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
let store: Store;
let server: ReturnType<typeof management>;
let base: string;
let list: string;
const input = { name: "Build Mac", mode: "run" };

beforeEach(async () => {
  store = new Store(":memory:", () => now);
  remote.mockReset();
  server = management(new Daemons(store, url, () => undefined), remote);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  list = base + "/api/v1/daemons";
});

afterEach(() => {
  server.close();
  server.closeAllConnections();
  store.close();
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
  const target = list + "/" + daemonId;
  const response = await fetch(target, { method: "DELETE" });
  expect(response.status).toBe(204);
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
  expect(JSON.stringify(spec)).not.toMatch(/agentId|agent_not_found|agents\./);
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
