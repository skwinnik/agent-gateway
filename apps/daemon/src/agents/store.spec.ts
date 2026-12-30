import { statSync, chmodSync, linkSync, readFileSync, symlinkSync, unlinkSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import { writePrivate, readConfig, lock } from "../local";
import { testHost } from "./test-host";
import { readAgents, commit, reviewed } from "./store";

test("absent and hand-written profiles for the same program", () => {
  const host = testHost();
  expect(readAgents(host).agents).toEqual({});
  const agents = {
    a: { command: "tool" },
    b: { command: "tool", args: ["a b"], env: { PROFILE: "b" } },
  };
  writePrivate(host.agents, JSON.stringify({ agents }));
  expect(readAgents(host).agents).toEqual(agents);
});

test("unsafe or malformed agent files never change the independent binding", () => {
  const host = testHost();
  const binding = {
    daemonId: crypto.randomUUID(),
    key: "dk_" + "x".repeat(43),
    url: "wss://example.test",
    headers: [],
  };
  writePrivate(host.config, JSON.stringify(binding));
  const bad = [
    "{",
    "{}",
    '{"agents":{},"\\u0061gents":{}}',
    '{"agents":{"x":{"command":"abc","command":"tool"}}}',
    ...[
      { command: " " },
      { command: "a/b" },
      { command: "./tool" },
      { command: "tool", env: { "a-b": "1" } },
      { command: "tool", args: ["\0"] },
      { args: [] },
    ].map((x) => JSON.stringify({ agents: { x } })),
    ...["", "-bad", "X", "a".repeat(65)].map((id) =>
      JSON.stringify({ agents: { [id]: { command: "a" } } }),
    ),
  ];
  for (const input of bad) {
    writePrivate(host.agents, input);
    expect(() => readAgents(host)).toThrow("agents.json");
    expect(readFileSync(host.agents, "utf8")).toBe(input);
  }
  writePrivate(host.agents, '{"agents":{}}');
  expect(() => readAgents({ ...host, uid: host.uid + 1 })).toThrow("agents.json");
  chmodSync(host.agents, 0o644);
  expect(() => readAgents(host)).toThrow("agents.json");
  chmodSync(host.agents, 0o600);
  linkSync(host.agents, host.agents + ".link");
  expect(() => readAgents(host)).toThrow("agents.json");
  unlinkSync(host.agents);
  symlinkSync(host.agents + ".link", host.agents);
  expect(() => readAgents(host)).toThrow("agents.json");
  expect(readConfig(host)).toEqual(binding);
});
test("rechecks under the write lock and preserves other profiles on removal", () => {
  const host = testHost();
  const change = { agentId: "constructor", revision: readAgents(host).revision };
  const release = lock(host, "agents");
  expect(() => commit(host, change, { command: "a" }, true)).toThrow("save");
  release();
  expect(() => commit(host, change, { command: "" }, true)).toThrow("save");
  const saved = commit(host, change, { command: "a" }, true);
  expect(statSync(host.agents).mode & 0o777).toBe(0o600);
  expect(() => reviewed(readAgents(host), change, true)).toThrow("changed");
  reviewed(readAgents(host), saved, false);
  writePrivate(host.agents, '{"agents":{"constructor":{"command":"b"},"other":{"command":"c"}}}');
  expect(() => commit(host, saved, { command: "d" })).toThrow("changed");
  const current = readAgents(host);
  expect(current.agents.constructor).toEqual({ command: "b" });
  const removed = commit(host, { ...saved, revision: current.revision });
  expect(readAgents(host)).toEqual({
    revision: removed.revision,
    agents: { other: { command: "c" } },
  });
});
test("the public custom profile is a valid account file", () => {
  const host = testHost();
  const guide = readFileSync("public-docs/agents.md", "utf8");
  writePrivate(host.agents, guide.split("```json")[1].split("```")[0]);
  expect(readAgents(host).agents.work.env).toEqual({ AGENT_PROFILE: "work" });
});
