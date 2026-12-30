import { join } from "node:path";
import { expect, vi, test } from "vite-plus/test";
import type { AgentCall } from "@agent-gateway/protocol";
import { writePrivate } from "../local";
import { testHost } from "./test-host";
import { readAgents } from "./store";
import { localCall } from "./socket";
import { commands, configureAgent } from "./cli";

const revision = "1".repeat(64),
  fingerprint = revision;
function wizard(answers: string[], existing = false, reason?: string) {
  const call = vi.fn(async (method: string) => {
    if (method === "agents.list")
      return { revision, agents: existing ? [{ agentId: "work" }] : [] };
    if (method === "agents.discover")
      return {
        candidates: [{ id: "opencode", command: "/opt/opencode", args: ["acp"], fingerprint }],
        hints: [{ base: "codex", registryId: "codex-acp" }],
      };
    if (method === "agents.registry")
      return {
        choices: [
          {
            registryId: "test",
            name: "Test",
            version: "1",
            distribution: "binary",
            reference: "https://example.test",
            fingerprint,
            reason,
          },
        ],
      };
    return { check: { protocolVersion: 1, capabilities: [] } };
  });
  const print = vi.fn();
  const ask = vi.fn(async () => answers.shift() ?? "");
  const pending = configureAgent(call as AgentCall, ask, print);
  return { pending, call, print, ask };
}
test("rescan and confirm a detected program", async () => {
  const { pending, call, print } = wizard(["work", "1", "r", "1", "y"]);
  await pending;
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    "agents.list",
    "agents.discover",
    "agents.discover",
    "agents.add",
  ]);
  expect(print).toHaveBeenCalledWith(expect.stringContaining("codex-acp"));
});
test("Registry review shows digest and prerequisites before any execution", async () => {
  const cancelled = wizard(["work", "2", "1", "n"]);
  await cancelled.pending;
  expect(cancelled.print).toHaveBeenCalledWith(expect.stringContaining("No SHA-256"));
  expect(cancelled.call).toHaveBeenCalledTimes(2);
  const unavailable = wizard(["work", "2", "1"], false, "Requires npx");
  await expect(unavailable.pending).rejects.toThrow("unavailable");
  expect(unavailable.print).toHaveBeenCalledWith(expect.stringContaining("Requires npx"));
  const confirmed = wizard(["work", "2", "1", "y"]);
  await confirmed.pending;
  expect(confirmed.call).toHaveBeenLastCalledWith(
    "agents.add",
    expect.objectContaining({ agentId: "work" }),
  );
});
test("custom settings use literal arguments and hidden input with explicit replacement", async () => {
  const { pending, call, ask, print } = wizard(
    ["work", "3", "tool", "y", "a b", "n", "TOKEN", "secret", "", "y"],
    true,
  );
  await pending;
  expect(ask).toHaveBeenCalledWith("Value (hidden): ", true);
  expect(ask).toHaveBeenLastCalledWith(expect.stringContaining("Replace and check"));
  expect(call).toHaveBeenLastCalledWith("agents.replace", {
    agentId: "work",
    revision,
    selection: { kind: "custom", command: "tool", args: ["a b"], env: { TOKEN: "secret" } },
  });
  expect(JSON.stringify(print.mock.calls)).not.toContain("secret");
});
test("noninteractive list, single and mixed checks and removal before enrollment", async () => {
  const host = testHost();
  const print = vi.fn();
  const call = localCall(host, new AbortController().signal, print);
  writePrivate(
    host.agents,
    JSON.stringify({
      agents: {
        bad: { command: "/missing" },
        work: { command: process.execPath, args: [join(import.meta.dirname, "fixture.ts")] },
      },
    }),
  );
  await commands(call, ["list"], print);
  expect(print).toHaveBeenCalledWith("direct");
  expect(print).toHaveBeenCalledWith(expect.stringContaining("work configured"));
  await expect(commands(call, ["check"], print)).rejects.toThrow("checks failed");
  expect(print).toHaveBeenCalledWith(expect.stringContaining("bad launch_failed"));
  expect(print).toHaveBeenCalledWith(expect.stringContaining("work ACP v1 compatible"));
  await commands(call, ["check", "work"], print);
  await commands(call, ["remove", "bad"], print);
  expect(Object.keys(readAgents(host).agents)).toEqual(["work"]);
});
