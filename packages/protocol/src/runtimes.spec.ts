import { test, expect } from "vite-plus/test";
import {
  RuntimeError,
  runtimeProtocol,
  runtimeId as idSchema,
  encodeReply,
  parseRuntimeRequest,
  readReply,
  failureReply,
  maxRuntimeBody,
} from "./runtimes";
const base = { jsonrpc: "2.0", id: crypto.randomUUID() };
const revision = "c".repeat(64),
  runtimeId = "work";
const removed = { revision, runtimeId };
const checked = { ...removed, check: { protocolVersion: 1, capabilities: [] } };
const save = { ...removed, selection: { kind: "custom", command: "tool" } };
test.each([
  ["list", {}, { revision, runtimes: [] }],
  ["discover", {}, { candidates: [], hints: [] }],
  ["registry", {}, { choices: [] }],
  ["add", save, checked],
  ["replace", save, checked],
  ["check", { runtimeId }, checked],
  ["remove", removed, removed],
])("round trip runtimes.%s with a correlated result or safe error", (name, params, result) => {
  const request = parseRuntimeRequest(
    JSON.stringify({ ...base, method: "runtimes." + name, params }),
  );
  const value = JSON.parse(encodeReply(request, result));
  expect(value.id).toBe(base.id);
  expect(readReply(request.method, value)).toEqual(result);
  expect(() =>
    readReply(request.method, JSON.parse(failureReply(base.id, Error("sensitive")))),
  ).toThrow("request");
});
test("reject malformed fields, overrides, unrelated results and oversized messages", () => {
  for (const [method, params] of [
    ["check", { runtimeId, command: "run" }],
    ["add", removed],
    ["remove", { runtimeId }],
    ["list", { x: 1 }],
    [
      "add",
      { ...save, selection: { kind: "detected", id: "a", fingerprint: revision, command: "run" } },
    ],
  ] as const)
    expect(() =>
      parseRuntimeRequest(JSON.stringify({ ...base, method: "runtimes." + method, params })),
    ).toThrow();
  expect(() => parseRuntimeRequest(" ".repeat(maxRuntimeBody + 1025))).toThrow("size");
  const request = parseRuntimeRequest(
    JSON.stringify({ ...base, method: "runtimes.list", params: {} }),
  );
  expect(() =>
    encodeReply(request, {
      revision,
      runtimes: Array(300).fill({ runtimeId, command: "a".repeat(4000) }),
    }),
  ).toThrow("size");
  expect(() => readReply("runtimes.check", { ...base, result: removed })).toThrow();
});

test("list replies include only a completed check and safe failure code when available", () => {
  const read = (lastCheck: unknown) =>
    readReply("runtimes.list", {
      ...base,
      result: { revision, runtimes: [{ runtimeId, command: "tool", lastCheck }] },
    });
  const failed = { status: "failed", code: "auth_required" };
  expect(read(failed).runtimes[0].lastCheck).toEqual(failed);
  expect(read(undefined).runtimes[0].lastCheck).toBeUndefined();
  expect(() => read({ ...failed, message: "raw output" })).toThrow();
  expect(() => read({ status: "failed", code: "cancelled" })).toThrow();
  expect(() => read({ status: "passed", args: ["sensitive"] })).toThrow();
});

test("runtime management has its own protocol and rejects canary envelopes", () => {
  expect(runtimeProtocol).toBe("agent-gateway.v1.runtimes");
  expect(maxRuntimeBody).toBe(32 * 1024);
  expect(idSchema.parse("a".repeat(64))).toHaveLength(64);
  for (const id of ["-bad", "Upper", "bad/id", "a".repeat(65)])
    expect(idSchema.safeParse(id).success).toBe(false);
  for (const request of [
    { method: "agents.list", params: {} },
    { method: "runtimes.check", params: { agentId: runtimeId } },
  ])
    expect(() => parseRuntimeRequest(JSON.stringify({ ...base, ...request }))).toThrow();
  expect(() => readReply("runtimes.list", { ...base, result: { revision, agents: [] } })).toThrow();
  const reply = JSON.parse(failureReply(base.id, new RuntimeError("runtime_not_found")));
  expect(reply.error.data).toBe("runtime_not_found");
  expect(() => readReply("runtimes.check", reply)).toThrow("No runtime");
});

test("registry selections preserve reviewed distribution metadata", () => {
  const selection = {
    kind: "registry",
    registryId: "claude-agent-acp",
    version: "1.2.3",
    distribution: "npx",
    fingerprint: revision,
  };
  const request = { ...base, method: "runtimes.add", params: { ...removed, selection } };
  expect(parseRuntimeRequest(JSON.stringify(request))).toEqual(request);
});

import {
  assistantsRuntimeRequest,
  assistantsRuntimeResults,
  runtimeResults,
  runtimeRequest,
} from "./runtimes";
test("only upgraded peers can read and check the built-in, never edit it", () => {
  const runtimeId = "builtin:pi";
  const request = { ...base, method: "runtimes.check", params: { runtimeId } };
  expect(assistantsRuntimeRequest.parse(request)).toEqual(request);
  expect(runtimeRequest.safeParse(request).success).toBe(false);
  expect(idSchema.safeParse(runtimeId).success).toBe(false);
  for (const method of ["runtimes.add", "runtimes.replace", "runtimes.remove"])
    expect(
      assistantsRuntimeRequest.safeParse({
        ...base,
        method,
        params: { ...(method === "runtimes.remove" ? removed : save), runtimeId },
      }).success,
    ).toBe(false);
  const builtin = { runtimeId, builtin: true };
  const list = {
    revision,
    runtimes: [
      builtin,
      {
        runtimeId: "pi",
        command: "external",
        lastCheck: { status: "passed", instructionModes: [] },
      },
    ],
  };
  expect(assistantsRuntimeResults["runtimes.list"].parse(list)).toEqual(list);
  expect(runtimeResults["runtimes.list"].safeParse(list).success).toBe(false);
  for (const extra of [
    { workspaceRoot: "/private/pi" },
    { command: "fake" },
    { lastCheck: { status: "passed", instructionModes: ["replace"] } },
    { lastCheck: { status: "failed", code: "timeout", instructionModes: [] } },
  ])
    expect(
      assistantsRuntimeResults["runtimes.list"].safeParse({
        revision,
        runtimes: [{ ...builtin, ...extra }],
      }).success,
    ).toBe(false);
});
