import { test, expect } from "vite-plus/test";
import { encodeReply, parseAgentRequest, readReply, failureReply, maxAgentBody } from "./agents";
const base = { jsonrpc: "2.0", id: crypto.randomUUID() };
const revision = "c".repeat(64),
  agentId = "work";
const removed = { revision, agentId };
const checked = { ...removed, check: { protocolVersion: 1, capabilities: [] } };
const save = { ...removed, selection: { kind: "custom", command: "tool" } };
test.each([
  ["list", {}, { revision, agents: [] }],
  ["discover", {}, { candidates: [], hints: [] }],
  ["registry", {}, { choices: [] }],
  ["add", save, checked],
  ["replace", save, checked],
  ["check", { agentId }, checked],
  ["remove", removed, removed],
])("round trip agents.%s with a correlated result or safe error", (name, params, result) => {
  const request = parseAgentRequest(JSON.stringify({ ...base, method: "agents." + name, params }));
  const value = JSON.parse(encodeReply(request, result));
  expect(value.id).toBe(base.id);
  expect(readReply(request.method, value)).toEqual(result);
  expect(() =>
    readReply(request.method, JSON.parse(failureReply(base.id, Error("sensitive")))),
  ).toThrow("request");
});
test("reject malformed fields, overrides, unrelated results and oversized messages", () => {
  for (const [method, params] of [
    ["check", { agentId, command: "run" }],
    ["add", removed],
    ["remove", { agentId }],
    ["list", { x: 1 }],
    [
      "add",
      { ...save, selection: { kind: "detected", id: "a", fingerprint: revision, command: "run" } },
    ],
  ] as const)
    expect(() =>
      parseAgentRequest(JSON.stringify({ ...base, method: "agents." + method, params })),
    ).toThrow();
  expect(() => parseAgentRequest(" ".repeat(maxAgentBody + 1025))).toThrow("size");
  const request = parseAgentRequest(JSON.stringify({ ...base, method: "agents.list", params: {} }));
  expect(() =>
    encodeReply(request, {
      revision,
      agents: Array(300).fill({ agentId, command: "a".repeat(4000) }),
    }),
  ).toThrow("size");
  expect(() => readReply("agents.check", { ...base, result: removed })).toThrow();
});

test("list replies include only a completed check and safe failure code when available", () => {
  const read = (lastCheck: unknown) =>
    readReply("agents.list", {
      ...base,
      result: { revision, agents: [{ agentId, command: "tool", lastCheck }] },
    });
  const failed = { status: "failed", code: "auth_required" };
  expect(read(failed).agents[0].lastCheck).toEqual(failed);
  expect(read(undefined).agents[0].lastCheck).toBeUndefined();
  expect(() => read({ ...failed, message: "raw output" })).toThrow();
  expect(() => read({ status: "failed", code: "cancelled" })).toThrow();
  expect(() => read({ status: "passed", args: ["sensitive"] })).toThrow();
});
