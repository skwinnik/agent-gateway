import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { RuntimeError, type RuntimeList, type RuntimeCall } from "@agent-gateway/protocol";
import { configureRuntime } from "./wizard";

const revision = "1".repeat(64);
const fingerprint = "2".repeat(64);
const enter = "\r";
const down = "\x1b[B";
const up = "\x1b[A";
const cancel = "\x03";
const add = down + enter;

async function wizard(unavailable = false, builtin = false) {
  vi.stubEnv("TERM", "xterm-256color");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const runtimes: RuntimeList["runtimes"] = builtin
    ? [{ runtimeId: "builtin:pi", builtin: true }]
    : [{ runtimeId: "work", command: "/bin/example" }];
  const call = vi.fn(async (method: string, params: { runtimeId?: string }) => {
    if (method === "runtimes.list") return { revision, runtimes: [...runtimes] };
    if (method === "runtimes.remove") {
      runtimes.splice(0, 1);
      return { revision, runtimeId: params.runtimeId };
    }
    if (method === "runtimes.discover")
      return {
        candidates: [{ id: "opencode", command: "/opt/opencode", args: ["acp"], fingerprint }],
        hints: [{ base: "codex", registryId: "codex-acp" }],
      };
    if (method === "runtimes.registry") {
      if (unavailable) throw new RuntimeError("registry_unavailable");
      const base = { registryId: "codex-acp", name: "Codex", version: "1.2.3", fingerprint };
      return {
        choices: [
          {
            ...base,
            distribution: "npx",
            reference: "@example/tool@1.2.3",
            reason: "Requires npx",
          },
          {
            ...base,
            distribution: "binary",
            target: "darwin-arm64",
            reference: "https://example.test/agent.zip",
          },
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
    if (method === "runtimes.add")
      runtimes.push({ runtimeId: params.runtimeId!, command: "/bin/new" });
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
  const done = configureRuntime(
    call as RuntimeCall,
    () => ({ account: "tester", home: "/home/tester", mode: "direct" }),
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

test("the first screen lists runtimes and only removes a selected runtime after confirmation", async () => {
  const { call, send, done, transcript } = await wizard();
  expect(transcript()).toContain("Configured runtimes (1)");
  expect(transcript()).toContain("work");
  expect(transcript()).toContain("/bin/example");
  expect(transcript()).toContain("Add runtime");
  const actions = await send(enter);
  expect(actions).toContain("Remove runtime");
  expect(actions).toContain("Replace runtime");
  const review = await send(down + enter);
  expect(review).toContain('Remove runtime "work"?');
  expect(await send(enter)).toContain("Manage runtime");
  expect(call).toHaveBeenCalledTimes(1);
  await send(down + enter, "escape");
  expect(call).toHaveBeenCalledTimes(1);
  const refreshed = await send(down + enter, "y" + enter);
  expect(refreshed).toContain("No runtimes configured");
  expect(refreshed).toContain("Add runtime");
  expect(refreshed.slice(refreshed.lastIndexOf("Agent Gateway"))).not.toContain("/bin/example");
  expect(call).toHaveBeenNthCalledWith(2, "runtimes.remove", { runtimeId: "work", revision });
  expect(call).toHaveBeenLastCalledWith("runtimes.list", {});
  expect(await send(enter)).toContain("Runtime ID");
  await send("escape", "escape");
  await done;
});

test("adding a runtime cannot replace an existing ID", async () => {
  const { call, send, done } = await wizard();
  expect(await send(add, "work" + enter)).toContain("This ID is in use");
  await send("escape", "escape");
  await done;
  expect(call.mock.calls.map(([method]) => method)).toEqual(["runtimes.list", "runtimes.list"]);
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
  expect(review).toMatch(/Command +\/opt\/opencode\s+Argument 1 +"acp"/);
  expect(review).toContain("Add and check?");
  expect(review).toMatch(/Account +tester\s+Home +\/home\/tester\s+Mode +direct/);
  expect(review).not.toMatch(/this account|Saves only/);
  expect(call).toHaveBeenCalledTimes(3);
  expect(await send("y" + enter)).toContain("Configured runtimes (2)");
  await send("escape");
  await done;
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    "runtimes.list",
    "runtimes.discover",
    "runtimes.discover",
    "runtimes.add",
    "runtimes.list",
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
  expect(review).toMatch(/Version +1\.2\.3\s+Build +binary\s+Target +darwin-arm64/);
  expect(review).toContain("No SHA-256");
  expect(review).toContain("downloaded");
  expect(await send("escape")).toContain("codex-acp");
  await send(enter, enter, "escape");
  await done;
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    "runtimes.list",
    "runtimes.discover",
    "runtimes.registry",
    "runtimes.list",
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
  expect(call).toHaveBeenCalledWith("runtimes.add", {
    runtimeId: "local",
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
  expect(call).toHaveBeenCalledWith("runtimes.replace", {
    runtimeId: "work",
    revision,
    selection: { kind: "custom", command: "tool", args: ["a b"], env: { TOKEN: "secret" } },
  });
  expect(transcript()).not.toContain("secret");
});

test("checks the read-only Built-in runtime by its exact ID", async () => {
  const { call, send, done, transcript } = await wizard(false, true);
  expect(transcript()).toMatch(/Built-in +Read-only/);
  const review = await send(enter);
  expect(review).toMatch(/Runtime ID +builtin:pi/);
  expect(review).toContain("Check Built-in");
  expect(review).not.toContain("Replace runtime");
  expect(await send(enter)).toContain("Built-in is ACP v1 compatible");
  expect(call).toHaveBeenCalledWith("runtimes.check", { runtimeId: "builtin:pi" });
  await send("escape");
  await done;
});
