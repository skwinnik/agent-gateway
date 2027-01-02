import { existsSync, readFileSync, appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
let adapterDefinition:
  | { command: string; args: string[]; env: { name: string; value: string }[] }
  | undefined;
async function runTool(input: string) {
  if (!adapterDefinition) return "No tools";
  const { Client } = await import("@modelcontextprotocol/client");
  const { StdioClientTransport } = await import("@modelcontextprotocol/client/stdio");
  const { command, args, env } = adapterDefinition;
  const client = new Client({ name: "external-fixture", version: "1" }, { logger: {} });
  try {
    await client.connect(
      new StdioClientTransport({
        command,
        args,
        env: Object.fromEntries(env.map((h) => [h.name, h.value])),
        stderr: "ignore",
      }),
    );
    const { tools } = await client.listTools();
    if (input === "mcp list") return tools.map((t) => t.name).join(" ");
    const result = await client.callTool({ name: tools[0].name, arguments: { id: "value" } });
    return result.isError ? "Denied" : "Succeeded";
  } finally {
    await client.close();
  }
}
const { TRACE, MODE } = process.env;
let sessionId = "",
  count = 0,
  promptId: unknown,
  waiting = 0;
const send = (value: object) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n");
const update = (update: object, id = sessionId) =>
  send({ method: "session/update", params: { sessionId: id, update } });
const text = (text: string, messageId?: string, id?: string) =>
  update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text }, messageId }, id);
const stop = (stopReason: string) => send({ id: promptId, result: { stopReason } });
function ask(i: number, title = "Run command") {
  send({
    id: MODE === "collision" && i === 1 ? promptId : "tool-" + i,
    method: "session/request_permission",
    params: {
      sessionId,
      toolCall: {
        toolCallId: "tool-" + i,
        kind: "execute",
        title,
        rawInput: { command: "echo " + i, path: "/tmp/file", password: "SECRET-RAW" },
      },
      options: [
        { optionId: "yes" + i, name: "Allow", kind: "allow_always" },
        { optionId: "no" + i, name: "No", kind: "reject_once" },
      ],
    },
  });
}
for await (const line of createInterface({ input: process.stdin })) {
  const rpc = JSON.parse(line);
  if (TRACE)
    appendFileSync(TRACE, JSON.stringify({ ...rpc, pid: process.pid, cwd: process.cwd() }) + "\n");
  const { id, method, params } = rpc;
  const error = (code: number, data?: object) =>
    send({ id, error: { code, data, message: "SECRET-ERR" } });
  if (["session/new", "session/resume", "session/load"].includes(method))
    adapterDefinition = params.mcpServers?.[0];
  if (method === "initialize") {
    process.stderr.write("SECRET-STDERR");
    if (MODE === "hang") continue;
    if (MODE === "bad") {
      process.stdout.write("invalid\n");
      continue;
    }
    if (MODE === "stderr-flood") {
      process.stderr.write("x".repeat(1024 * 1024 + 1));
      continue;
    }
    if (MODE === "many") {
      for (let i = 0; i < 34; i++)
        update({
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "x".repeat(512 * 1024) },
        });
      continue;
    }
    if (MODE === "flood") {
      process.stdout.write("x".repeat(1024 * 1024 + 1));
      continue;
    }
    if (MODE === "auth") {
      error(-32000);
      continue;
    }
    const capabilities = {
      loadSession: ["both", "load", "missing", "transient", "auth-load"].includes(MODE ?? ""),
      sessionCapabilities: {
        systemPrompt:
          TRACE && existsSync(TRACE + ".cap")
            ? JSON.parse(readFileSync(TRACE + ".cap", "utf8"))
            : null,
        resume: ["both", "resume"].includes(MODE ?? "") ? {} : null,
        close: MODE === "close" ? {} : null,
      },
    };
    const bytes = Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        id: MODE === "wrong" ? 99 : id,
        result: {
          protocolVersion: MODE === "v2" ? 2 : 1,
          agentInfo:
            MODE === "codex"
              ? { name: "@agentclientprotocol/codex-acp", version: "2.18.0" }
              : MODE === "claude"
                ? { name: "@agentclientprotocol/claude-agent-acp", version: "0.120.1" }
                : { name: MODE === "spoof" ? "agent-gateway-pi" : "Tést", version: "1" },
          ...(["codex", "claude", "unknown"].includes(MODE ?? "") && {
            _meta: { steering: { supported: true } },
          }),
          agentCapabilities: capabilities,
        },
      }) + "\n",
    );
    const split = bytes.indexOf(195) + 1;
    process.stdout.write(bytes.subarray(0, split));
    await delay(2);
    process.stdout.write(bytes.subarray(split));
  } else if (method === "session/new") {
    if (MODE === "reject-mcp" && params.mcpServers.length) {
      error(-32602);
      continue;
    }
    if (MODE === "auth-new") {
      error(-32000);
      continue;
    }
    sessionId = randomUUID();
    send({ id, result: { sessionId } });
  } else if (method === "session/close") send({ id, result: {} });
  else if (method === "_session/steering") {
    const text = params.prompt[0].text;
    if (text === "hang") continue;
    if (text === "race") stop("end_turn");
    send({
      id,
      result: {
        outcome: ["promptRequired", "startedNewTurn", "bad"].includes(text) ? text : "injected",
      },
    });
  } else if (method === "session/resume" || method === "session/load") {
    sessionId = params.sessionId;
    if (MODE === "auth-load") {
      error(-32000);
      continue;
    }
    if (MODE === "missing" || MODE === "transient") {
      error(-32002, { sessionId: MODE === "missing" ? sessionId : "other" });
      continue;
    }
    if (method === "session/load") {
      text("SECRET-REPLAY");
      update({ sessionUpdate: "tool_call", toolCallId: "old", title: "old" });
      ask(3);
    }
    send({ id, result: {} });
  } else if (method === "session/prompt") {
    promptId = id;
    count++;
    const input = params.prompt.at(-1).text;
    if (input === "mcp" || input === "mcp list") {
      text(await runTool(input));
      stop("end_turn");
      continue;
    }
    if (input === "exit") {
      text("partial");
      process.exit(0);
    }
    if (input === "auth") {
      error(-32000);
      continue;
    }
    if (input === "ignore" || input === "wait" || input === "race") {
      waiting = -1;
      text(input);
      if (input === "ignore") waiting = -2;
      if (input === "race") waiting = -3;
      continue;
    }
    if (input === "allow" || input === "unsafe" || input === "secret") {
      waiting = 2;
      ask(
        1,
        input === "secret" ? "token=PRIVATE-CANARY" : input === "unsafe" ? " " : "Run command",
      );
      ask(2);
      continue;
    }
    if (input === "stream") {
      text("foreign", undefined, "another");
      update({
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "SECRET-THOUGHT" },
      });
      text("first", "a");
      text(" part", "a");
      update({
        sessionUpdate: "tool_call",
        toolCallId: "one",
        title: "Read",
        status: "in_progress",
        rawOutput: "SECRET-RAW",
      });
      text("second", "b");
      update({ sessionUpdate: "tool_call_update", toolCallId: "one", status: "completed" });
      text("third");
      text("!");
    } else if (input === "slow") {
      text("partial ");
      await delay(1800);
      text("complete");
    } else if (!input.startsWith("empty")) text("Turn " + count + " — " + input);
    stop(input.split(":")[1] ?? "end_turn");
  } else if (method === "session/cancel" && waiting !== -2) {
    update({ sessionUpdate: "tool_call_update", toolCallId: "one", status: "failed" });
    stop(waiting === -3 ? "end_turn" : "cancelled");
    waiting = 0;
  } else if (rpc.result?.outcome && waiting > 0 && --waiting === 0) stop("end_turn");
}
