import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { join } from "node:path";
import { parentChannel } from "./channel";
import type { DebugRecord } from "@agent-gateway/protocol";
import { Duplex, Readable, Writable } from "node:stream";
import {
  ClientApp,
  ndJsonStream,
  type SystemPrompt,
  type NewSessionRequest,
} from "@agentclientprotocol/sdk";
import { type PiSettings } from "@agent-gateway/protocol";
import { expect, onTestFinished, test } from "vite-plus/test";
import { adapter, type Adapter } from "../../sessions/adapter";
import type { ToolRpc } from "../../sessions/tool-channel";
import { vi } from "vite-plus/test";
import { testHost } from "../test-host";

async function fixture() {
  const { home, dir } = testHost();
  const requests: {
    path?: string;
    headers: IncomingHttpHeaders;
    body: {
      model: string;
      stream: boolean;
      tools?: unknown;
      messages: { role: string; content: unknown }[];
    };
  }[] = [];
  let closed = false;
  let resume = () => {};
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    requests.push({ path: req.url, headers: req.headers, body });
    const last = body.messages.at(-1)?.content;
    if (
      body.messages[0]?.content?.startsWith("Summarize") &&
      requests[0]?.body.messages.at(-1)?.content === "fail summary"
    )
      return res.writeHead(503).end("private-key");
    if (last === "redirect") return res.writeHead(307, { Location: "/leaked" }).end();
    if (last === "denied" || last === "error")
      return res.writeHead(last === "denied" ? 401 : 503).end("private-key proxy-value");
    res.writeHead(200, { "content-type": "text/event-stream" });
    function send(delta: object, finish_reason: string | null = null) {
      res.write(
        "data: " +
          JSON.stringify({
            id: "test",
            object: "chat.completion.chunk",
            model: body.model,
            choices: [{ index: 0, delta, finish_reason }],
            usage: {
              prompt_tokens: last === "compact" || last === "fail summary" ? 127000 : 10,
              completion_tokens: 2,
              total_tokens: last === "compact" || last === "fail summary" ? 127002 : 12,
            },
          }) +
          "\n\n",
      );
    }
    if (last === "split") {
      const raw = Buffer.from(
        'data: {"choices":[{"delta":{"content":"🌈"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"!"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
      const cut = raw.indexOf("🌈") + 1;
      res.write(raw.subarray(0, cut));
      setTimeout(() => res.end(raw.subarray(cut)), 20);
      return;
    }
    send({ role: "assistant", content: "hello" });
    if (last === "join")
      await new Promise<void>((resolve) => {
        resume = resolve;
      });
    if (last === "hold") {
      res.on("close", () => {
        closed = true;
      });
      return;
    }
    const task = body.messages.findLast((m: { role: string }) => m.role === "user")?.content;
    if (
      body.tools?.length &&
      (["multi", "broken", "empty", "wait", "repeat", "loop"].includes(last) ||
        task === "loop" ||
        task === "repeat")
    ) {
      const name = "Tasks_read",
        id = task === "loop" ? "id" + requests.length : task === "empty" ? "" : "one";
      send({
        tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: '{"id":' } }],
      });
      send({
        tool_calls: [
          { index: 0, function: { arguments: task === "broken" ? "invalid" : '"item"}' } },
        ],
      });
      if (task === "multi" || task === "wait")
        send({
          tool_calls: [
            {
              index: 1,
              id: "two",
              type: "function",
              function: { name: "Tasks_write", arguments: "{}" },
            },
          ],
        });
      send({}, "tool_calls");
    } else if (last === "shell")
      send(
        {
          tool_calls: [
            {
              index: 0,
              id: "one",
              type: "function",
              function: { name: "bash", arguments: JSON.stringify({ command: "touch marker" }) },
            },
          ],
        },
        "tool_calls",
      );
    else send({ content: " there" }, "stop");
    res.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const defaults: PiSettings = {
    baseUrl: "http://127.0.0.1:" + address.port + "/nested/v1/",
    model: "test/model",
    key: "private-key",
    auth: { mode: "bearer" },
    headers: [
      { name: "X-Proxy", value: "!echo proxy-value" },
      { name: "X-Other", value: "$TOKEN" },
    ],
    version: "a".repeat(64),
  };
  async function start(
    options: Partial<PiSettings> = {},
    systemPrompt?: SystemPrompt,
    local?: Adapter,
    observe?: boolean,
  ) {
    const initial =
      observe === undefined
        ? undefined
        : { processId: crypto.randomUUID(), generation: observe ? crypto.randomUUID() : null };
    const child = spawn(
      process.execPath,
      process.env.TEST_PACKAGED_PI
        ? [process.env.TEST_PACKAGED_PI]
        : [
            "--import",
            import.meta.resolve("vite-plus/register"),
            join(import.meta.dirname, "index.ts"),
          ],
      {
        cwd: home,
        env: { HOME: home, OPENAI_API_KEY: "ambient", TOKEN: "do-not-expand" },
        stdio: initial
          ? ["pipe", "pipe", "pipe", "pipe", "pipe"]
          : ["pipe", "pipe", "pipe", "pipe"],
      },
    );
    let errors = "";
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    const events: DebugRecord[] = [];
    const channel = child.stdio[4];
    let generation: string | null = initial?.generation ?? null;
    const activate =
      channel instanceof Duplex
        ? parentChannel(
            channel,
            (current, event) => {
              if (current === generation) events.push(event);
            },
            () => {},
          )
        : undefined;
    const enable = (on: boolean) =>
      new Promise<void>((resolve) => {
        generation = on ? crypto.randomUUID() : null;
        activate?.(generation, resolve);
      });
    const pipe = child.stdio[3];
    if (!(pipe instanceof Writable)) throw Error("No bootstrap pipe");
    pipe.end(
      JSON.stringify({
        workspace: home,
        directory: dir,
        channel: local?.channel,
        settings: { ...defaults, ...options },
        diagnostics: initial,
      }),
    );
    const app = new ClientApp();
    const updates: string[] = [],
      notifications: unknown[] = [];
    app.onNotification("session/update", ({ params: { update } }) => {
      notifications.push(update);
      if (
        (update.sessionUpdate === "agent_message_chunk" ||
          update.sessionUpdate === "user_message_chunk") &&
        update.content.type === "text"
      )
        updates.push(update.content.text);
    });
    const connection = app.connect(
      ndJsonStream(
        Writable.toWeb(child.stdin),
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
      ),
    );
    const close = () => {
      connection.close();
      child.kill();
    };
    onTestFinished(() => {
      close();
      expect(errors).not.toMatch(/private-key|proxy-value/);
    });
    const { agent } = connection;
    const init = await agent.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
    expect(init.agentCapabilities).toMatchObject({
      loadSession: true,
      sessionCapabilities: { resume: {}, systemPrompt: { mode: { override: {} } } },
    });
    const params: NewSessionRequest = {
      cwd: home,
      mcpServers: local ? [local.descriptor] : [],
      systemPrompt,
    };
    return {
      close,
      enable,
      channel,
      events,
      updates,
      notifications,
      create: async (mcpServers = params.mcpServers) =>
        (await agent.request("session/new", { ...params, mcpServers })).sessionId,
      recover: (id: string, method: "session/resume" | "session/load") =>
        agent.request(method, { ...params, sessionId: id }),
      prompt: (sessionId: string, text: string) =>
        agent.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }),
      cancel: (sessionId: string) => agent.notify("session/cancel", { sessionId }),
    };
  }
  return { start, requests, home, dir, resume: () => resume(), closed: () => closed };
}

test("isolates concurrent chats and resumes or replays only the requested ID in fresh children", async () => {
  const { start, requests } = await fixture();
  const [a, b] = await Promise.all([start(), start()]);
  const [first, second] = await Promise.all([a.create(), b.create()]);
  expect(first).not.toBe(second);
  await Promise.all([a.prompt(first, "first"), b.prompt(second, "second")]);
  expect(a.updates).toEqual(["hello", " there"]);
  a.close();
  b.close();
  const [c, d, e] = await Promise.all([start(), start(), start()]);
  await c.recover(first, "session/resume");
  expect(c.updates).toEqual([]);
  await d.recover(second, "session/load");
  expect(d.updates).toEqual(["second", "hello there"]);
  await c.prompt(first, "follow up");
  expect(JSON.stringify(requests.at(-1)!.body.messages)).toContain("first");
  expect(JSON.stringify(requests.at(-1)!.body.messages)).not.toContain("second");
  const missing = crypto.randomUUID();
  await expect(e.recover(missing, "session/resume")).rejects.toMatchObject({
    code: -32002,
    data: { sessionId: missing },
  });
}, 20000);

test("sends literal headers only for the selected auth mode", async () => {
  const { start, requests, dir } = await fixture();
  for (const auth of [
    { mode: "bearer" },
    { mode: "api-key" },
    { mode: "custom", name: "X-Custom", prefix: "!key " },
    { mode: "none" },
  ] as const) {
    const child = await start({ auth, key: auth.mode === "none" ? null : "private-key" });
    await child.prompt(await child.create(), "test");
    child.close();
    const { path, headers, body } = requests.at(-1)!;
    expect(path).toBe("/nested/v1/chat/completions");
    expect(body).toMatchObject({ model: "test/model", stream: true });
    expect(headers["x-proxy"]).toBe("!echo proxy-value");
    expect(headers["x-other"]).toBe("$TOKEN");
    expect(headers.authorization).toBe(auth.mode === "bearer" ? "Bearer private-key" : undefined);
    expect(headers["x-api-key"]).toBe(auth.mode === "api-key" ? "private-key" : undefined);
    expect(headers["x-custom"]).toBe(auth.mode === "custom" ? "!key private-key" : undefined);
    expect(JSON.stringify(body)).not.toMatch(/private-key|proxy-value|ambient/);
  }
  for (const name of readdirSync(dir))
    expect(readFileSync(join(dir, name), "utf8")).not.toMatch(/private-key|proxy-value/);
  expect(requests).toHaveLength(4);
}, 20000);

test("refuses redirects, sanitizes errors, and cancels a live stream once", async () => {
  const { start, requests, closed } = await fixture();
  const child = await start();
  const id = await child.create();
  for (const text of ["redirect", "denied", "error"]) {
    const result = child.prompt(id, text);
    await expect(result).rejects.toMatchObject({ code: text === "denied" ? -32000 : -32603 });
    await expect(result).rejects.not.toThrow(/private-key|proxy-value/);
  }
  const pending = child.prompt(id, "hold");
  await expect.poll(() => child.updates).toEqual(["hello"]);
  await child.cancel(id);
  await expect(pending).resolves.toMatchObject({ stopReason: "cancelled" });
  await expect.poll(closed).toBe(true);
  expect(requests).toHaveLength(4);
  expect(child.updates).toEqual(["hello"]);
}, 10000);

test.each(["append", "override", undefined])(
  "constrains %s through compaction, resume and load",
  async (mode) => {
    const { start, requests, home } = await fixture();
    mkdirSync(join(home, ".pi", "extensions"), { recursive: true });
    for (const file of [
      "AGENTS.md",
      "SYSTEM.md",
      ".pi/SYSTEM.md",
      ".pi/settings.json",
      ".pi/extensions/unsafe.ts",
    ])
      writeFileSync(join(home, file), "hostile default");
    const prompt = mode
      ? { mode, content: [{ type: "text" as const, text: "exact\ntext" }] }
      : undefined;
    const expected =
      mode === "override"
        ? "exact\ntext"
        : "You are a helpful assistant." + (mode ? "\n\nexact\ntext" : "");
    const child = await start({}, prompt, undefined, true);
    const id = await child.create();
    await child.prompt(id, "/status");
    expect(requests).toHaveLength(1);
    expect(requests[0].body.messages.at(-1)?.content).toBe("/status");
    await child.prompt(id, "compact");
    const captured = child.events.filter((e) => e.phase === "request");
    child.close();
    for (const method of ["session/resume", "session/load"] as const) {
      const fresh = await start({}, prompt, undefined, true);
      await fresh.recover(id, method);
      await fresh.prompt(id, method === "session/load" ? "shell" : "after");
      captured.push(...fresh.events.filter((e) => e.phase === "request"));
      fresh.close();
    }
    expect(requests).toHaveLength(5);
    expect(captured.map((e) => e.data.body)).toEqual(requests.map((r) => r.body));
    expect(captured.map((e) => [e.purpose, e.call])).toEqual([
      ["assistant", 1],
      ["assistant", 1],
      ["compaction", 1],
      ["assistant", 2],
      ["assistant", 1],
    ]);
    expect(captured[2].rpcId).toBe(captured[3].rpcId);
    expect(JSON.stringify(captured)).not.toMatch(/private-key|proxy-value/);
    expect(requests[2].body.messages[0].content).toMatch(/Summarize/);
    for (const { body } of requests.filter((_, i) => i !== 2)) {
      expect(body.tools).toBeUndefined();
      expect(body.messages.filter((m) => m.role === "system")).toEqual([
        { role: "system", content: expected },
      ]);
      expect(JSON.stringify(body)).not.toContain("hostile default");
    }
    expect(existsSync(join(home, "marker"))).toBe(false);
  },
  20000,
);

async function localAdapter() {
  const local = await adapter(
    crypto.randomUUID(),
    ["Tasks_read", "Tasks_write"].map((name) => ({
      name,
      handle: crypto.randomUUID(),
      description: "Task operation",
      inputSchema: { type: "object", properties: { id: { type: "string" } } },
    })),
  );
  if (process.env.TEST_PACKAGED_PI)
    local.descriptor.args = [
      join(process.env.TEST_PACKAGED_PI, "../../../index.mjs"),
      "--internal-mcp",
    ];
  onTestFinished(() => local.close());
  const rpc = vi.fn<ToolRpc>().mockResolvedValue({
    kind: "result",
    content: [{ type: "text", text: "success" }],
    structuredContent: { count: 2 },
  });
  local.activate(
    {
      daemonId: crypto.randomUUID(),
      instanceId: crypto.randomUUID(),
      generation: 1,
      turnId: crypto.randomUUID(),
      conversationId: crypto.randomUUID(),
      environmentRevision: 1,
    },
    { bindingId: crypto.randomUUID(), sessionId: "test" },
    rpc,
  );
  return { local, rpc };
}
test("checks only initialize and accepts only the exact adapter bound over the private pipe", async () => {
  const { start, requests } = await fixture(),
    { local, rpc } = await localAdapter(),
    spec = local.descriptor;
  expect(spec.env.map((e) => e.name)).toEqual(["GATEWAY_MCP_SOCKET", "GATEWAY_MCP_KEY"]);
  expect(JSON.stringify(spec)).not.toMatch(/private-key|proxy-value|ambient/);
  for (const servers of [
    [spec],
    [],
    [spec, spec],
    [{ ...spec, command: "/bin/false" }],
    [{ ...spec, args: ["--version"] }],
    [{ ...spec, env: [...spec.env, { name: "TOKEN", value: "secret" }] }],
  ]) {
    const child = await start(
      {},
      undefined,
      servers[0] === spec && servers.length === 1 ? undefined : local,
    );
    await expect(child.create(servers)).rejects.toMatchObject({ code: -32602 });
    child.close();
  }
  const child = await start({}, undefined, local);
  await child.create();
  expect(requests).toEqual([]);
  expect(rpc).not.toHaveBeenCalled();
  child.close();
}, 20000);

test("streams ordered text, assembles split calls, and matches refusal and structured data", async () => {
  const { start, requests } = await fixture(),
    { local, rpc } = await localAdapter(),
    child = await start({}, undefined, local, true);
  rpc.mockResolvedValueOnce({ kind: "failure", reason: "denied" });
  const id = await child.create();
  expect(await child.prompt(id, "multi")).toMatchObject({ stopReason: "end_turn" });
  expect(requests).toHaveLength(2);
  expect(requests[0].body.tools).toMatchObject([
    {
      function: {
        name: "Tasks_read",
        description: "Task operation",
        parameters: { properties: { id: { type: "string" } } },
      },
    },
    { function: { name: "Tasks_write" } },
  ]);
  expect(rpc.mock.calls.map(([r]) => r.params)).toMatchObject([
    { arguments: { id: "item" } },
    { arguments: {} },
  ]);
  expect(requests[1].body.messages.slice(-2)).toMatchObject([
    { role: "tool", tool_call_id: "one", content: "Permission denied." },
    { role: "tool", tool_call_id: "two", content: 'success\n{"count":2}' },
  ]);
  expect(child.notifications).toMatchObject([
    { sessionUpdate: "agent_message_chunk" },
    { sessionUpdate: "tool_call" },
    { status: "failed" },
    { sessionUpdate: "tool_call" },
    { status: "completed" },
    { sessionUpdate: "agent_message_chunk" },
    { sessionUpdate: "agent_message_chunk" },
  ]);
  expect(JSON.stringify(child.notifications)).not.toMatch(/item|success|count|Tasks_read/);
  await expect
    .poll(() => child.events.filter((e) => e.phase === "request").map((e) => e.call))
    .toEqual([1, 2]);
  expect(JSON.stringify(child.events)).not.toContain(local.channel.key);
  expect(JSON.stringify(child.events)).not.toMatch(
    /Tasks_read|Tasks_write|Permission denied|private-key/,
  );
  expect(JSON.stringify(requests.map((r) => r.body))).not.toContain(local.channel.key);
}, 15000);
test("rejects malformed, unadvertised and duplicate work and limits model rounds", async () => {
  const { start, requests } = await fixture(),
    { local, rpc } = await localAdapter(),
    child = await start({}, undefined, local);
  const id = await child.create();
  await child.prompt(id, "broken");
  await child.prompt(id, "shell");
  await expect(child.prompt(id, "empty")).rejects.toThrow();
  expect(rpc).not.toHaveBeenCalled();
  await expect(child.prompt(id, "repeat")).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(1);
  const count = requests.length;
  expect(await child.prompt(id, "loop")).toMatchObject({ stopReason: "max_turn_requests" });
  expect(requests).toHaveLength(count + 8);
  expect(rpc).toHaveBeenCalledTimes(9);
}, 15000);
test("cancellation during review prevents the next call and completion", async () => {
  const { start, requests } = await fixture(),
    { local, rpc } = await localAdapter(),
    child = await start({}, undefined, local);
  rpc.mockImplementation(
    (_r, signal) =>
      new Promise((resolve) =>
        signal.addEventListener("abort", () => resolve({ kind: "failure", reason: "cancelled" })),
      ),
  );
  const id = await child.create(),
    turn = child.prompt(id, "wait");
  await expect.poll(() => rpc.mock.calls.length).toBe(1);
  await child.cancel(id);
  expect(await turn).toMatchObject({ stopReason: "cancelled" });
  await expect.poll(() => rpc.mock.calls[0][1].aborted).toBe(true);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(1);
}, 15000);

test("loads coherent exchanges as visible text only and compacts complete pairs without tools", async () => {
  const { start, requests, dir } = await fixture(),
    { local, rpc } = await localAdapter(),
    child = await start({}, undefined, local);
  const id = await child.create();
  await child.prompt(id, "multi");
  child.close();
  const file = join(dir, id + ".json"),
    raw = readFileSync(file, "utf8");
  expect(raw).not.toContain(local.channel.key);
  expect(raw).not.toMatch(/private-key|proxy-value/);
  const load = await start({}, undefined, local);
  await load.recover(id, "session/load");
  expect(load.updates).toEqual(["multi", "hello", "hello there"]);
  expect(load.notifications).toHaveLength(3);
  expect(requests).toHaveLength(2);
  await load.prompt(id, "compact");
  expect(requests.at(-1)!.body.messages.filter((m) => m.role === "tool")).toHaveLength(2);
  load.close();
  const resume = await start({}, undefined, local);
  await resume.recover(id, "session/resume");
  expect(resume.notifications).toEqual([]);
  await resume.prompt(id, "after");
  expect(requests[3].body.tools).toBeUndefined();
  expect(requests[3].body.messages.filter((m) => m.role === "tool")).toHaveLength(2);
  expect(requests[4].body.tools).toHaveLength(2);
  expect(requests[4].body.messages.filter((m) => m.role === "tool")).toHaveLength(0);
  resume.close();
  const entries = JSON.parse(raw);
  const cut = entries.findIndex(
    (e: { message?: { role: string } }) => e.message?.role === "toolResult",
  );
  writeFileSync(file, JSON.stringify(entries.slice(0, cut + 1)));
  const broken = await start({}, undefined, local);
  await expect(broken.recover(id, "session/load")).rejects.toThrow();
  expect(rpc).toHaveBeenCalledTimes(2);
}, 20000);

test("optional observation can change generations or lose its channel on a warm Pi session", async () => {
  const { start, requests } = await fixture();
  const child = await start({}, undefined, undefined, false);
  const id = await child.create();
  await child.prompt(id, "cold");
  expect(child.events).toEqual([]);
  await child.enable(true);
  await child.prompt(id, "warm");
  await child.enable(false);
  const count = child.events.length;
  expect(count).toBeGreaterThan(0);
  await child.prompt(id, "disabled");
  expect(child.events).toHaveLength(count);
  await child.enable(true);
  child.channel?.destroy();
  expect(await child.prompt(id, "after loss")).toMatchObject({ stopReason: "end_turn" });
  expect(requests).toHaveLength(4);
  expect(child.updates).toHaveLength(8);
  const plain = await start();
  expect(plain.channel).toBeUndefined();
  await plain.prompt(await plain.create(), "ordinary");
}, 15000);
test("a failed summary never attempts the assistant request", async () => {
  const { start, requests } = await fixture();
  const child = await start({}, undefined, undefined, true);
  const id = await child.create();
  await child.prompt(id, "fail summary");
  await expect(child.prompt(id, "next")).rejects.toMatchObject({ code: -32603 });
  expect(requests).toHaveLength(2);
  expect(child.events.filter((e) => e.phase === "request").map((e) => e.purpose)).toEqual([
    "assistant",
    "compaction",
  ]);
});
test("streamed UTF-8, usage, safe failures, cancellation and mid-stream enabling", async () => {
  const { start, requests, resume, dir } = await fixture();
  const child = await start({}, undefined, undefined, true);
  const id = await child.create();
  await child.prompt(id, "split");
  const chunks = child.events.filter((e) => e.phase === "chunk");
  expect(chunks.map((e) => e.data.delta)).toEqual(["🌈", "!"]);
  expect(chunks[0].data.firstContentMs).toBeGreaterThan(0);
  expect(chunks[1].data.finish).toBe("stop");
  expect(chunks.some((e) => e.data.usage)).toBe(false);
  expect(child.events.at(-1)).toMatchObject({ phase: "end", data: { httpStatus: 200 } });
  await child.enable(false);
  child.events.length = 0;
  const pending = child.prompt(id, "join");
  await expect.poll(() => child.updates.at(-1)).toBe("hello");
  await child.enable(true);
  resume();
  await pending;
  expect(child.events.map((e) => e.phase)).toEqual(["chunk", "end"]);
  expect(child.events[0].data.firstContentMs).toBeUndefined();
  expect(child.events[0].data).toMatchObject({
    delta: " there",
    usage: { total_tokens: 12 },
    partial: true,
  });
  await expect(child.prompt(id, "denied")).rejects.toMatchObject({ code: -32000 });
  expect(child.events.at(-1)?.data).toMatchObject({ httpStatus: 401, outcome: "auth_required" });
  const hold = child.prompt(id, "hold");
  await expect.poll(() => child.updates.at(-1)).toBe("hello");
  await child.cancel(id);
  await hold;
  await expect.poll(() => child.events.at(-1)?.data.outcome).toBe("cancelled");
  expect(JSON.stringify(child.events)).not.toMatch(/private-key|proxy-value/);
  expect(requests).toHaveLength(4);
  const plain = await start();
  const plainId = await plain.create();
  await plain.prompt(plainId, "split");
  expect(plain.updates).toEqual(child.updates.slice(0, 2));
  const entries = (key: string) =>
    JSON.parse(readFileSync(join(dir, key + ".json"), "utf8"))
      .slice(1)
      .map((e: { message: { content: unknown } }) => e.message.content);
  expect(entries(id).slice(0, 2)).toEqual(entries(plainId));
  expect(requests).toHaveLength(5);
  const failed = await start({ baseUrl: "http://127.0.0.1:1" }, undefined, undefined, true);
  await expect(failed.prompt(await failed.create(), "error")).rejects.toMatchObject({
    code: -32603,
  });
  expect(failed.events.at(-1)?.data.outcome).toBe("transport_failure");
  expect(failed.events.at(-1)?.data.httpStatus).toBeUndefined();
}, 15000);
