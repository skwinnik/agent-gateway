import { expect, test } from "vite-plus/test";
import { sameOwner, sessionCommand, sessionFrame, sessionLimits, sessionReply } from "./sessions";
const owner = {
  daemonId: crypto.randomUUID(),
  generation: 1,
  instanceId: crypto.randomUUID(),
  conversationId: crypto.randomUUID(),
  environmentRevision: 1,
  turnId: crypto.randomUUID(),
};
const params = {
  owner,
  runtimeId: "local",
  workspace: "/app",
  text: "hello",
  session: null,
  deadline: 500,
};
const command = { jsonrpc: "2.0", id: "s:1", method: "sessions.start", params };
test("execution cannot mix scopes, override launch or use management IDs", () => {
  expect(sessionCommand.parse(command)).toEqual(command);
  for (const key of Object.keys(owner))
    expect(sameOwner(owner, { ...owner, [key]: crypto.randomUUID() })).toBe(false);
  for (const extra of [
    { daemonId: owner.daemonId },
    { command: "sh" },
    { args: [] },
    { env: {} },
    { workspace: "." },
  ])
    expect(sessionCommand.safeParse({ ...command, params: { ...params, ...extra } }).success).toBe(
      false,
    );
  for (const extra of [{ id: crypto.randomUUID() }, { method: "sessions.exec" }])
    expect(sessionCommand.safeParse({ ...command, ...extra }).success).toBe(false);
  expect(() =>
    sessionFrame(sessionCommand, " ".repeat(sessionLimits.frame) + JSON.stringify(command)),
  ).toThrow("large");
});
test("progress, ready authorization and ordinary ACKs have distinct shapes", () => {
  const rpc = { jsonrpc: "2.0" },
    point = { owner, sequence: 1 },
    session = { sessionId: "opaque", bindingId: crypto.randomUUID() };
  expect(
    sessionReply.safeParse({
      ...rpc,
      method: "sessions.progress",
      params: { ...point, event: { kind: "ready", session } },
    }).success,
  ).toBe(true);
  expect(
    sessionCommand.safeParse({ ...rpc, method: "sessions.ack", params: { ...point, session } })
      .success,
  ).toBe(false);
  expect(
    sessionCommand.safeParse({ ...rpc, method: "sessions.prompt", params: point }).success,
  ).toBe(false);
});
