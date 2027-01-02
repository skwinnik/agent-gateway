import { test, expect } from "vite-plus/test";
import { randomUUID as uuid } from "node:crypto";
import {
  mcpProtocol,
  debugProtocol,
  supportsDebug,
  registrationProtocols,
  modelsProtocol,
  supportsModels,
  supportsAssistants,
  supportsSteering,
  supportsSessions,
  supportsRuntimes,
  assistantsCommand,
  mcpCommand,
  mcpInbound,
  mcpReply,
  sessionFrame,
  sessionLimits,
  sameOwner,
} from "./index";

const owner = {
  daemonId: uuid(),
  generation: 1,
  instanceId: uuid(),
  conversationId: uuid(),
  turnId: uuid(),
  environmentRevision: 1,
};
const catalogId = uuid(),
  bindingId = uuid(),
  session = { bindingId, sessionId: "session" },
  rpc = { jsonrpc: "2.0", id: "m:" + uuid() };
test("negotiates MCP above Debug and keeps earlier session commands strict", () => {
  expect(registrationProtocols.slice(0, 3)).toEqual([mcpProtocol, debugProtocol, modelsProtocol]);
  for (const supports of [
    supportsDebug,
    supportsModels,
    supportsAssistants,
    supportsSteering,
    supportsSessions,
    supportsRuntimes,
  ])
    expect(supports(mcpProtocol)).toBe(true);
  for (const command of [
    {
      method: "sessions.start",
      params: {
        owner,
        session,
        runtimeId: "work",
        workspace: "scratch",
        text: "hi",
        deadline: 123,
        catalogId,
      },
    },
    { method: "sessions.continue", params: { owner, bindingId, catalogId } },
  ]) {
    const frame = { ...rpc, id: "s:" + uuid(), ...command };
    expect(mcpCommand.parse(frame)).toEqual(frame);
    expect(assistantsCommand.safeParse(frame).success).toBe(false);
  }
});
test("scopes list, invocation, cancellation and replies and bounds encoded frames", () => {
  const params = { owner, catalogId, session, handle: uuid(), arguments: { value: 1 } };
  const call = { ...rpc, method: "mcp.call", params };
  for (const value of [
    call,
    { ...rpc, method: "mcp.list", params: { owner, catalogId, offset: 0 } },
    { jsonrpc: "2.0", method: "mcp.cancel", params: { owner, requestId: rpc.id } },
  ])
    expect(mcpInbound.parse(value)).toEqual(value);
  for (const extra of [
    { level: "allow" },
    { url: "http://x" },
    { session: null },
    { owner: { ...owner, generation: 0 } },
    { arguments: [] },
    { agentId: uuid() },
  ])
    expect(mcpInbound.safeParse({ ...call, params: { ...params, ...extra } }).success).toBe(false);
  expect(mcpInbound.safeParse({ ...call, id: "s:" + uuid() }).success).toBe(false);
  expect(sameOwner(owner, { ...owner, turnId: uuid() })).toBe(false);
  for (const value of [
    { kind: "page", tools: [], next: null },
    { kind: "result", content: [], structuredContent: { ok: true } },
    { kind: "failure", reason: "uncertain" },
  ]) {
    const reply = { ...rpc, result: { owner, value } };
    expect(sessionFrame(mcpReply, JSON.stringify(reply))).toEqual(reply);
  }
  expect(() =>
    sessionFrame(
      mcpInbound,
      JSON.stringify({
        ...call,
        params: { ...params, arguments: { x: "界".repeat(sessionLimits.frame / 2) } },
      }),
    ),
  ).toThrow("large");
});
