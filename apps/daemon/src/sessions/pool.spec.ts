import { execFileSync } from "node:child_process";
import { piId, type PiSettings } from "@agent-gateway/protocol";
import { piArgs } from "../runtimes/builtin";
import { writePrivate } from "../local";
import { Prompt } from "./prompt";
import {
  existsSync,
  readdirSync,
  realpathSync,
  readFileSync,
  unlinkSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { expect, test, vi, onTestFinished } from "vite-plus/test";
import { agentFixture } from "./test-agent";
import { LostContext } from "./pool";
import { failure } from "./client";

test("independent sessions, warm reuse, capacity and optional idle close", async () => {
  const { pool, start, signal, trace } = agentFixture("close", { processes: 2, idle: 200 });
  const first = await pool.prepare(start, signal);
  const second = await pool.prepare(
    { ...start, owner: { ...start.owner, conversationId: crypto.randomUUID() } },
    signal,
  );
  expect(first.binding.sessionId).not.toBe(second.binding.sessionId);
  await expect(
    pool.prepare(
      { ...start, owner: { ...start.owner, conversationId: crypto.randomUUID() } },
      signal,
    ),
  ).rejects.toThrow("busy");
  pool.release(start.owner.conversationId);
  const reused = await pool.prepare({ ...start, session: first.binding }, signal);
  expect(reused.live).toBe(first.live);
  pool.release(start.owner.conversationId);
  await expect.poll(() => trace().some((r) => r.method === "session/close")).toBe(true);
  await pool.close();
  expect(second.live.connection.signal.aborted).toBe(true);
  expect(trace().filter((r) => r.method === "session/new")).toHaveLength(2);
});
test.each(["changed", "missing"])(
  "rejects %s binding evidence before exposing saved context",
  async (mode) => {
    const { pool, start, signal, trace, host, configure } = agentFixture("both");
    const { binding } = await pool.prepare(start, signal);
    pool.release(start.owner.conversationId);
    if (mode === "changed") configure("load");
    else unlinkSync(join(host.dir, "binding-local.json"));
    await expect(pool.prepare({ ...start, session: binding }, signal)).rejects.toBeInstanceOf(
      LostContext,
    );
    expect(trace().map((r) => r.method)).toEqual(["initialize", "session/new"]);
  },
);
test.each([
  ["both", "resume"],
  ["resume", "resume"],
  ["load", "load"],
  ["full", "lost"],
  ["missing", "lost"],
  ["transient", "agent_error"],
  ["auth-load", "auth_required"],
  ["auth-new", "auth_required"],
])("native setup with %s", async (mode, result) => {
  const { pool, start, signal, trace } = agentFixture(mode);
  const attempt = async () => {
    const first = await pool.prepare(start, signal);
    pool.release(start.owner.conversationId, true);
    const next = await pool.prepare({ ...start, session: first.binding }, signal);
    expect(next.binding).toEqual(first.binding);
    return trace()
      .find((r) => r.method === "session/resume" || r.method === "session/load")
      .method.split("/")[1];
  };
  expect(await attempt().catch((e) => (e instanceof LostContext ? "lost" : failure(e)))).toBe(
    result,
  );
  expect(trace().some((r) => r.method === "session/prompt" || r.method === "session/close")).toBe(
    false,
  );
  if (mode === "load")
    await expect
      .poll(() => trace().find((r) => r.id === "tool-3")?.result?.outcome)
      .toEqual({ outcome: "cancelled" });
});
test.each(["codex", "claude", "unknown", "full"])(
  "uses only the live %s adapter's support",
  async (mode) => {
    const { pool, start, signal } = agentFixture(mode);
    const result = await pool.prepare(start, signal);
    expect(result.evidence.compatible).toBe(mode === "codex" || mode === "claude");
    expect(result.evidence.agentInfo?.version).toBeTruthy();
  },
);

const settings: PiSettings = {
  model: "test",
  auth: { mode: "bearer" },
  key: "key-sentinel",
  headers: [{ name: "X-Proxy", value: "header-sentinel" }],
  version: "a".repeat(64),
  baseUrl: "http://127.0.0.1:1/v1",
};
test.each(["scratch", "host"])(
  "Pi runs only the bundled entry with private session storage in %s mode",
  async (mode) => {
    const { host, start, signal, pool } = agentFixture();
    start.runtimeId = piId;
    vi.stubEnv("TMPDIR", host.home);
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    if (mode === "scratch") start.workspace = "scratch";
    const first = await pool.prepare(start, signal, undefined, settings);
    expect(first.live.pid).toBeGreaterThan(0);
    expect(first.live.pid).not.toBe(process.pid);
    expect(first.live.entry).toBe(piArgs().at(-1));
    const processInfo = execFileSync(
      "ps",
      [process.platform === "darwin" ? "-Eww" : "eww", "-p", String(first.live.pid)],
      { encoding: "utf8" },
    );
    expect(processInfo).toContain(first.live.entry);
    expect(processInfo).not.toContain("sentinel");
    expect(first.evidence.agentInfo?.name).toBe("agent-gateway-pi");
    const id = start.owner.conversationId;
    const current = { ...start, session: first.binding };
    pool.release(id, true);
    const next = await pool.prepare(current, signal, undefined, settings);
    expect(next.binding).toEqual(first.binding);
    expect(next.live.pid).not.toBe(first.live.pid);
    pool.release(id);
    await expect(pool.prepare(current, signal)).rejects.toThrow("invalid_config");
    const path = join(host.dir, "pi-sessions", id, first.binding.sessionId + ".json");
    const entries = JSON.parse(readFileSync(path, "utf8"));
    expect(JSON.stringify(entries)).not.toContain("sentinel");
    const cwd = entries[0].cwd;
    if (mode === "scratch") {
      expect(cwd.startsWith(realpathSync(host.home) + "/agent-gateway-")).toBe(true);
      expect(readdirSync(cwd)).toEqual([]);
    } else expect(cwd).toBe(host.home);
    expect(existsSync(join(cwd, first.binding.sessionId + ".json"))).toBe(false);
    entries[0].version = -1;
    writePrivate(path, JSON.stringify(entries));
    await expect(pool.prepare(current, signal, undefined, settings)).rejects.toThrow();
  },
  15000,
);
test.each(["local", piId])("unavailable Host paths fail before launching %s", async (runtimeId) => {
  const { pool, host, start, signal, trace } = agentFixture();
  const missing = join(host.home, "missing");
  for (const workspace of [missing, host.runtimes, "relative"])
    await expect(
      pool.prepare(
        { ...start, runtimeId, workspace },
        signal,
        undefined,
        runtimeId === piId ? settings : undefined,
      ),
    ).rejects.toThrow("workspace_unavailable");
  expect(existsSync(missing)).toBe(false);
  expect(trace()).toEqual([]);
  expect(existsSync(join(host.dir, "pi-sessions"))).toBe(false);
});
test("Pi rejects a substituted private session directory even for a valid host path", async () => {
  const { pool, host, start, signal } = agentFixture();
  symlinkSync(host.home, join(host.dir, "pi-sessions"));
  await expect(
    pool.prepare({ ...start, runtimeId: piId }, signal, undefined, settings),
  ).rejects.toThrow("workspace_unavailable");
});
test("a spoofed Pi identity remains external and cannot receive bootstrap settings", async () => {
  const { pool, start, signal, trace } = agentFixture("spoof");
  const external = await pool.prepare(start, signal);
  expect(external.evidence.agentInfo?.name).toBe("agent-gateway-pi");
  pool.release(start.owner.conversationId);
  await expect(pool.prepare(start, signal, undefined, settings)).rejects.toThrow("invalid_config");
  expect(JSON.stringify(trace())).not.toContain("sentinel");
});
test.each(["resume", "load"])(
  "live system prompts on new and %s, including changed capabilities",
  async (mode) => {
    const { host, pool, start, signal, trace } = agentFixture(mode);
    const path = join(host.home, "log.cap");
    writePrivate(path, "{}");
    start.instructions = { mode: "replace", text: "Policy" };
    await expect(pool.prepare(start, signal)).rejects.toThrow("unsupported_instruction_mode");
    writePrivate(path, JSON.stringify({ mode: { override: {} } }));
    const { binding } = await pool.prepare(start, signal);
    pool.release(start.owner.conversationId, true);
    const reuse = { ...start, session: binding };
    await pool.prepare(reuse, signal);
    pool.release(start.owner.conversationId, true);
    writePrivate(path, "null");
    await expect(pool.prepare(reuse, signal)).rejects.toThrow("invalid_config");
    const setups = trace().filter((r) => ["session/new", "session/" + mode].includes(r.method));
    expect(setups).toHaveLength(2);
    for (const call of setups)
      expect(call.params.systemPrompt).toEqual({
        mode: "override",
        content: [{ type: "text", text: "Policy" }],
      });
    expect(trace().some((r) => r.method === "session/prompt")).toBe(false);
  },
);
test.each(["resume", "load"])(
  "context prefix occurs once and never switches to native on %s",
  async (mode) => {
    const { pool, host, start, signal, trace } = agentFixture(mode);
    const id = start.owner.conversationId;
    start.instructions = { mode: "append", text: "Original" };
    const first = await pool.prepare(start, signal);
    const run = async (prepared: typeof first, text: string) =>
      new Prompt(prepared, () => {}).run(text);
    const telegram = "Telegram user 10\nhello";
    await run(first, telegram);
    pool.release(id);
    start.session = first.binding;
    await run(await pool.prepare(start, signal), "second");
    pool.release(id, true);
    writePrivate(join(host.home, "log.cap"), "{}");
    await run(await pool.prepare(start, signal), "recovered");
    pool.release(id, true);
    writePrivate(join(host.home, "log.cap"), "null");
    await run(await pool.prepare(start, signal, first.binding.bindingId), "pending");
    const block = (text: string) => ({ type: "text", text });
    expect(
      trace()
        .filter((r) => r.method === "session/prompt")
        .map((r) => r.params.prompt),
    ).toEqual([
      [block("Original"), block(telegram)],
      [block("second")],
      [block("recovered")],
      [block("Original"), block("pending")],
    ]);
    expect(trace().every((r) => !r.params?.systemPrompt)).toBe(true);
  },
);
test("native Append is explicit, blank settings omit systemPrompt and denied setup never prompts", async () => {
  const { pool, start, signal, trace, host, configure } = agentFixture("auth-new");
  writePrivate(join(host.home, "log.cap"), "{}");
  start.instructions = { text: "Test", mode: "append" };
  await expect(pool.prepare(start, signal)).rejects.toThrow();
  configure("both");
  await pool.prepare({ ...start, instructions: undefined }, signal);
  const setups = trace().filter((r) => r.method === "session/new");
  expect(setups[0].params.systemPrompt.mode).toBe("append");
  expect(setups[1].params.systemPrompt).toBeUndefined();
  expect(trace().some((r) => r.method === "session/prompt")).toBe(false);
});

test.each(["load", "resume", "fresh", "reject-mcp"])(
  "scopes the adapter to %s setup and releases it on rejection or eviction",
  async (mode) => {
    const { pool, start, signal, trace } = agentFixture(mode);
    start.catalogId = crypto.randomUUID();
    start.workspace = "scratch";
    start.instructions = { mode: "append", text: "Keep these instructions" };
    const rpc = vi.fn<import("./tool-channel").ToolRpc>().mockResolvedValue({
      kind: "page",
      tools: [{ name: "Tasks_read", handle: crypto.randomUUID(), inputSchema: { type: "object" } }],
      next: null,
    });
    const prepare = async (fresh?: string) => pool.prepare(start, signal, fresh, undefined, rpc);
    if (mode === "reject-mcp") {
      await expect(prepare()).rejects.toThrow();
      const attempt = trace().filter((t) => t.method === "session/new");
      expect(attempt).toHaveLength(1);
      expect(existsSync(attempt[0].params.mcpServers[0].env[0].value)).toBe(false);
      return;
    }
    const first = await prepare();
    const path = first.adapter!.descriptor.env[0].value;
    const setup = trace().find((t) => t.method === "session/new").params;
    expect(setup.mcpServers).toEqual([first.adapter!.descriptor]);
    expect(first.prefix).toEqual(start.instructions.text);
    start.session = first.binding;
    pool.release(start.owner.conversationId);
    const warm = await prepare();
    expect(warm.live).toBe(first.live);
    expect(warm.adapter).toBe(first.adapter);
    expect(rpc).toHaveBeenCalledOnce();
    pool.release(start.owner.conversationId, true);
    expect(existsSync(path)).toBe(false);
    start.catalogId = crypto.randomUUID();
    const restored = await prepare(mode === "fresh" ? first.binding.bindingId : undefined);
    const recovery = trace()
      .filter((t) => t.method === "session/" + (mode === "fresh" ? "new" : mode))
      .at(-1).params;
    expect(recovery.mcpServers).toEqual([restored.adapter!.descriptor]);
    expect(restored.adapter!.descriptor).not.toEqual(first.adapter!.descriptor);
    expect(rpc.mock.calls.map(([r]) => r.method)).toEqual(["mcp.list", "mcp.list"]);
    if (mode !== "fresh") {
      expect(recovery.cwd).toBe(setup.cwd);
      expect(restored.prefix).toBeUndefined();
    } else expect(restored.prefix).toBe(start.instructions.text);
    await pool.close();
    expect(existsSync(restored.adapter!.descriptor.env[0].value)).toBe(false);
  },
);

test.each(["append", "replace", "absent", "context", "unsupported"] as const)(
  "Debug reflects actual %s setup, reuse, recovery and replacement",
  async (mode) => {
    const { watch, host, pool, trace, start, signal } = agentFixture(
      mode === "append" ? "load" : "resume",
    );
    if (mode !== "context")
      writePrivate(
        join(host.home, "log.cap"),
        mode === "unsupported" ? "{}" : JSON.stringify({ mode: { override: {} } }),
      );
    if (mode !== "absent")
      start.instructions = {
        mode: mode === "replace" || mode === "unsupported" ? "replace" : "append",
        text: "Policy\n ",
      };
    const records = watch();
    if (mode === "unsupported") {
      await expect(pool.prepare(start, signal)).rejects.toThrow("unsupported_instruction_mode");
      expect(records.at(-1)?.data.outcome).toBe("unsupported_instruction_mode");
      expect(records.some((r) => r.operation === "session/prompt")).toBe(false);
      return;
    }
    for (const action of ["create", "reuse", "recover", "replace"]) {
      start.owner = { ...start.owner, turnId: crypto.randomUUID() };
      const ready = await pool.prepare(
        start,
        signal,
        action === "replace" ? start.session?.bindingId : undefined,
      );
      await new Prompt(ready, () => {}).run("hello");
      start.session = ready.binding;
      pool.release(start.owner.conversationId, action !== "create");
    }
    expect(
      records
        .filter((r) => ["create", "reuse", "recover", "replace"].includes(r.operation))
        .map((r) => r.operation),
    ).toEqual(["create", "reuse", "recover", "replace"]);
    const observed = records
      .filter((r) => r.phase === "request" && r.direction === "out" && r.operation !== "initialize")
      .map((r) => [r.operation, r.data.mode, r.data.blocks]);
    const actual = trace()
      .filter((r) => r.method && r.method !== "initialize")
      .map((r) => [
        r.method,
        r.params.systemPrompt?.mode,
        (r.params.systemPrompt?.content ?? r.params.prompt)?.map((b: { text: string }) => b.text),
      ]);
    expect(observed).toEqual(actual);
    expect(
      records.filter((r) => r.data.delivery === "context" && r.operation === "session/prompt"),
    ).toHaveLength(mode === "context" ? 2 : 0);
  },
);
