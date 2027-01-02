import { test, expect } from "vite-plus/test";
import {
  debugAcp,
  debugDelta,
  debugDispatch,
  debugRequest,
  DebugFilter,
  providerSecrets,
  type Owner,
} from "./index";

const pi = {
  baseUrl: "https://private.test",
  auth: { mode: "bearer" as const },
  key: "secret-sentinel",
  headers: [{ name: "X-Tenant", value: "header-sentinel" }],
  model: "test",
  version: "0".repeat(64),
};
test("context and dispatch exclude credentials and launch material", () => {
  const filter = new DebugFilter(providerSecrets(pi));
  const instructions = { mode: "append" as const, text: "include " + pi.key };
  expect(filter.instructions(instructions)).toEqual({ mode: "append", text: "[omitted]" });
  const data = debugDispatch(
    {
      jsonrpc: "2.0",
      method: "sessions.start",
      id: "s:1",
      params: {
        owner: {} as Owner,
        workspace: "scratch",
        session: null,
        runtimeId: "builtin:pi",
        text: "hello",
        instructions,
        deadline: 1,
        pi,
      },
    },
    filter,
  );
  expect(data).toEqual({
    instructions: filter.instructions(instructions),
    text: "hello",
    omitted: true,
  });
  expect(filter.data({ text: "Bearer danger" })).toEqual({ text: "[omitted]", omitted: true });
  expect(filter.data({ title: "\u001b[0m" })).toEqual({ omitted: true });
  expect(filter.data({ text: "x".repeat(131073) })).toEqual({ omitted: true });
});
test("private fields, tool inputs and reasoning cannot escape ACP or provider projection", () => {
  const filter = new DebugFilter(["launch-private"]);
  expect(
    debugAcp(
      {
        update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hidden" } },
      },
      filter,
    ),
  ).toEqual({ omitted: true });
  expect(
    debugAcp(
      {
        update: {
          sessionUpdate: "tool_call",
          title: "launch-private",
          rawInput: { private: true },
          toolCallId: "one",
        },
      },
      filter,
    ),
  ).toEqual({ toolCallId: "one", omitted: true, title: "[omitted]" });
  expect(
    debugRequest(
      JSON.stringify({
        model: "model",
        messages: [{ role: "user", content: "hello", private: "hidden" }],
        secret: "hidden",
      }),
      filter,
    ),
  ).toMatchObject({
    body: { model: "model", messages: [{ role: "user", content: "hello" }] },
    omitted: true,
  });
  expect(
    debugDelta({ choices: [{ delta: { content: "ok", reasoning: "hidden" } }] }, filter),
  ).toEqual({ delta: "ok", omitted: true });
});
test.each(providerSecrets(pi))("streamed echoes cannot reconstruct %s", (secret) => {
  for (let n = 1; n < secret.length; n++) {
    const acp = new DebugFilter([secret]),
      provider = new DebugFilter([secret]);
    const chunks = ["output ", secret.slice(0, n), secret.slice(n)];
    const a = chunks.map((text) =>
      debugAcp(
        { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } },
        acp,
      ),
    );
    const b = chunks.map((content) => debugDelta({ choices: [{ delta: { content } }] }, provider));
    expect(a.map((d) => d.text).join("")).not.toContain(secret);
    expect(b.map((d) => d.delta).join("")).not.toContain(secret);
    expect(a.at(-1)?.omitted && b.at(-1)?.omitted).toBe(true);
  }
});

test("interleaved tool patches cannot join a launch credential in the timeline", () => {
  const filter = new DebugFilter(["launch-private"]);
  const title = (title: string) =>
    debugAcp({ update: { sessionUpdate: "tool_call_update", toolCallId: "a", title } }, filter);
  const first = title("launch-");
  debugAcp(
    {
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "message" } },
    },
    filter,
  );
  const last = title("private");
  expect([first.title, last.title].join("")).not.toContain("launch-private");
  expect(last.omitted).toBe(true);
});
