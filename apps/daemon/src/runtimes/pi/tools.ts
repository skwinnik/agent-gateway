import { isDeepStrictEqual } from "node:util";
import { RequestError, type NewSessionRequest } from "@agentclientprotocol/sdk";
import { mcpLimits, sessionLimits } from "@agent-gateway/protocol";
import type { Tool, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { descriptor, type Channel } from "../../sessions/descriptor";

export async function connectTools(servers: NewSessionRequest["mcpServers"], trusted?: Channel) {
  if (!trusted && servers.length === 0) return;
  if (!trusted || !isDeepStrictEqual(servers, [descriptor(trusted, true)]))
    throw RequestError.invalidParams();
  const { command, args, env } = descriptor(trusted, true);
  const client = new Client({ name: "gateway-pi", version: "1" }, { logger: {} });
  const transport = new StdioClientTransport({
    command,
    args,
    env: Object.fromEntries(env.map(({ name, value }) => [name, value])),
    stderr: "ignore",
  });
  const signal = AbortSignal.timeout(sessionLimits.setup);
  try {
    await client.connect(transport, { signal });
    const tools: Tool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor }, { signal });
      if (!page.tools.length || tools.length + page.tools.length > mcpLimits.tools) throw Error();
      for (const { name, description, inputSchema } of page.tools)
        tools.push({ name, description: description ?? "", parameters: inputSchema });
      cursor = page.nextCursor;
    } while (cursor);
    return { tools, client };
  } catch {
    await client.close().catch(() => {});
    throw RequestError.internalError();
  }
}

export async function invoke(
  adapter: NonNullable<Awaited<ReturnType<typeof connectTools>>>,
  call: ToolCall,
  signal: AbortSignal,
  progressId: string,
): Promise<ToolResultMessage> {
  const result: ToolResultMessage = {
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    timestamp: Date.now(),
    content: [{ type: "text", text: "Invalid tool request." }],
    isError: true,
  };
  if (
    call.argumentsError ||
    !adapter.tools.some((t) => t.name === call.name) ||
    Buffer.byteLength(JSON.stringify(call.arguments)) > sessionLimits.frame - 4096
  )
    return result;
  signal.throwIfAborted();
  try {
    const reply = await adapter.client.callTool(
      { name: call.name, arguments: call.arguments, _meta: { "gateway/progress": progressId } },
      { signal, timeout: sessionLimits.turn },
    );
    const text = reply.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
    if (reply.structuredContent) text.push(JSON.stringify(reply.structuredContent));
    return {
      ...result,
      content: [{ type: "text", text: text.join("\n") || "No content." }],
      isError: !!reply.isError,
    };
  } catch {
    return {
      ...result,
      content: [{ type: "text", text: "Outcome unknown. Check the service before retrying." }],
    };
  }
}
