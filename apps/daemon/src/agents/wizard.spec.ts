import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { AgentError, type AgentCall } from "@agent-gateway/protocol";
import { configureAgent } from "./wizard";

const revision = "1".repeat(64);
const fingerprint = "2".repeat(64);
const enter = "\r";
const down = "\x1b[B";
const up = "\x1b[A";
const cancel = "\x03";
const add = down + enter;

async function wizard(unavailable = false) {
  vi.stubEnv("TERM", "xterm-256color");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const agents = [{ agentId: "work", command: "/bin/example" }];
  const call = vi.fn(async (method: string, params: { agentId?: string }) => {
    if (method === "agents.list") return { revision, agents: [...agents] };
    if (method === "agents.remove") {
      agents.splice(0, 1);
      return { revision, agentId: params.agentId };
    }
    if (method === "agents.discover")
      return {
        candidates: [{ id: "opencode", command: "/opt/opencode", args: ["acp"], fingerprint }],
        hints: [{ base: "codex", registryId: "codex-acp" }],
      };
    if (method === "agents.registry") {
      if (unavailable) throw new AgentError("registry_unavailable");
      const base = { registryId: "codex-acp", name: "Codex", version: "1.2.3", fingerprint };
      return {
        choices: [
          {
            ...base,
            distribution: "npx",
            reference: "@example/tool@1.2.3",
            reason: "Requires npx",
          },
          { ...base, distribution: "binary", reference: "https://example.test/agent.zip" },
          {
            ...base,
            name: "Other",
            registryId: "other",
            distribution: "uvx",
            reference: "other@2.0.0",
          },
        ],
      };
    }
    if (method === "agents.add") agents.push({ agentId: params.agentId!, command: "/bin/new" });
    return { check: { protocolVersion: 1, capabilities: ["image"] } };
  });
  const input = Object.assign(new PassThrough(), { isTTY: true });
  const output = new PassThrough();
  // Like stdout, keep the same output open when a prompt unpipes its renderer.
  vi.spyOn(output, "end").mockImplementation(() => output);
  const controller = new AbortController();
  let log = "";
  output.setEncoding("utf8").on("data", (chunk: string) => {
    log += stripVTControlCharacters(chunk);
  });
  const done = configureAgent(
    call as AgentCall,
    () => "tester  ·  /home/tester  ·  direct",
    controller.signal,
    { input, output },
  );
  onTestFinished(async () => {
    controller.abort();
    await done;
    expect(input.listenerCount("keypress")).toBe(0);
  });
  await setImmediate();
  await setImmediate();
  async function send(...keys: string[]) {
    let start = log.length;
    for (const key of keys) {
      start = log.length;
      if (key === "escape") input.emit("keypress", "\x1b", { name: "escape", sequence: "\x1b" });
      else input.write(key);
      await setImmediate();
      await setImmediate();
    }
    return log.slice(start);
  }
  return { call, send, done, transcript: () => log };
}

test("the first screen lists profiles and only removes a selected profile after confirmation", async () => {
  const { call, send, done, transcript } = await wizard();
  expect(transcript()).toContain("Configured agents (1)");
  expect(transcript()).toContain("work");
  expect(transcript()).toContain("/bin/example");
  expect(transcript()).toContain("Add agent");
  const actions = await send(enter);
  expect(actions).toContain("Remove agent");
  expect(actions).toContain("Replace agent");
  const review = await send(down + enter);
  expect(review).toContain('Remove agent "work"?');
  expect(await send(enter)).toContain("Manage agent");
  expect(call).toHaveBeenCalledTimes(1);
  await send(down + enter, "escape");
  expect(call).toHaveBeenCalledTimes(1);
  const refreshed = await send(down + enter, "y" + enter);
  expect(refreshed).toContain("No agents configured");
  expect(refreshed).toContain("Add agent");
  expect(refreshed.slice(refreshed.lastIndexOf("Agent Gateway"))).not.toContain("/bin/example");
  expect(call).toHaveBeenNthCalledWith(2, "agents.remove", { agentId: "work", revision });
  expect(call).toHaveBeenLastCalledWith("agents.list", {});
  expect(await send(enter)).toContain("Agent ID");
  await send("escape", "escape");
  await done;
});

test("adding an agent cannot replace an existing ID", async () => {
  const { call, send, done } = await wizard();
  expect(await send(add, "work" + enter)).toContain("This ID is in use");
  await send("escape", "escape");
  await done;
  expect(call.mock.calls.map(([method]) => method)).toEqual(["agents.list", "agents.list"]);
});

test("validate the ID inline, rescan, and confirm a detected program with the keyboard", async () => {
  const { call, send, done, transcript } = await wizard();
  await send(add);
  expect(await send("A" + enter)).toContain("lowercase");
  const source = await send("\x7f", "local" + enter);
  expect(source).toContain("Choose a source");
  expect(source).toContain("esc back");
  const found = await send(enter);
  expect(found).toContain("ACP adapter missing");
  expect(found).toContain("codex-acp");
  await send("r" + enter);
  const review = await send(enter);
  expect(review).toContain("/opt/opencode acp");
  expect(review).toContain("Add and check?");
  expect(review).toContain("Run as tester");
  expect(review).not.toMatch(/this account|Saves only/);
  expect(call).toHaveBeenCalledTimes(3);
  expect(await send("y" + enter)).toContain("Configured agents (2)");
  await send("escape");
  await done;
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    "agents.list",
    "agents.discover",
    "agents.discover",
    "agents.add",
    "agents.list",
  ]);
  expect(transcript()).toContain("ACP v1 compatible");
  expect(transcript()).not.toContain("Provider access");
});

test("adapter hints filter the registry and review shows download details only after selection", async () => {
  const { call, send, done } = await wizard();
  const registry = await send(add, "local" + enter, enter, down + enter);
  expect(registry).toContain("Requires npx");
  expect(registry).toContain("binary");
  expect(registry).not.toContain("Other");
  expect(registry).not.toContain("agent.zip");
  const review = await send(enter);
  expect(review).toContain("https://example.test/agent.zip");
  expect(review).toContain("No SHA-256");
  expect(review).toContain("downloaded");
  expect(await send("escape")).toContain("codex-acp");
  await send(enter, enter, "escape");
  await done;
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    "agents.list",
    "agents.discover",
    "agents.registry",
    "agents.list",
  ]);
});

test("search skips missing tools and keeps the reviewed distribution when saving", async () => {
  const { call, send, done } = await wizard();
  await send(add, "local" + enter, down + enter);
  expect(await send("npx")).toContain("Requires npx");
  expect(await send(enter)).not.toContain("Add and check");
  await send("\x7f\x7f\x7f", "other");
  expect(await send(enter)).toContain("Add and check");
  await send("y" + enter, "escape");
  await done;
  expect(call).toHaveBeenCalledWith("agents.add", {
    agentId: "local",
    revision,
    selection: {
      kind: "registry",
      registryId: "other",
      version: "1.2.3",
      distribution: "uvx",
      fingerprint,
    },
  });
});

test("unavailable registry leaves other sources accessible and Ctrl+C cancels", async () => {
  const { call, send, done, transcript } = await wizard(true);
  const source = await send(add, "local" + enter, down + enter);
  expect(source).toContain("Could not read the ACP Registry");
  expect(source).toContain("Custom");
  await send(cancel);
  await done;
  expect(transcript()).toContain("Cancelled.");
  expect(call).toHaveBeenCalledTimes(2);
});

test("custom settings survive review and replacement never displays secret values", async () => {
  const { call, send, done, transcript } = await wizard();
  await send(enter, enter, up + enter, "tool" + enter, down + enter, "a b" + enter);
  await send(up + enter, "TOKEN" + enter, "secret" + enter);
  const review = await send(enter);
  expect(review).toContain("Replace and check?");
  expect(review).toContain("replaces all settings");
  expect(review).toContain('"a b"');
  expect(review).toContain("TOKEN");
  await send("escape", enter, "y" + enter, "escape");
  await done;
  expect(call).toHaveBeenCalledWith("agents.replace", {
    agentId: "work",
    revision,
    selection: { kind: "custom", command: "tool", args: ["a b"], env: { TOKEN: "secret" } },
  });
  expect(transcript()).not.toContain("secret");
});
