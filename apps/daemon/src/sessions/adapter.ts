import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, connect, type Socket } from "node:net";
import { join } from "node:path";
import { Server } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import {
  mcpLimits,
  mcpResult,
  sessionLimits,
  type Owner,
  type SessionBinding,
  type McpDeclaration,
  type McpResult,
} from "@agent-gateway/protocol";
import { z } from "zod";
import type { ToolRpc } from "./tool-channel";

import { descriptor } from "./descriptor";
export { adapterMode } from "./descriptor";
const request = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("list"), offset: z.int().nonnegative() }),
  z.strictObject({
    method: z.literal("call"),
    progressId: z.uuidv4().optional(),
    name: z.string(),
    arguments: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({ method: z.literal("cancel") }),
]);
const inbound = z.strictObject({ key: z.string(), id: z.uuidv4(), request });
const reply = z.strictObject({ id: z.uuidv4(), value: mcpResult });
const limit = sessionLimits.frame;
function lines(socket: Socket, receive: (item: unknown) => void) {
  let pending = "";
  socket.setEncoding("utf8");
  socket.on("error", () => socket.destroy());
  socket.on("data", (data: string) => {
    const parts = (pending + data).split("\n");
    pending = parts.pop()!;
    if (Buffer.byteLength(pending) > limit) return socket.destroy();
    try {
      for (const line of parts) {
        if (Buffer.byteLength(line) > limit) throw Error();
        receive(JSON.parse(line));
      }
    } catch {
      socket.destroy();
    }
  });
}
function send(socket: Socket, value: object) {
  const data = JSON.stringify(value);
  if (Buffer.byteLength(data) > limit || socket.writableLength > sessionLimits.buffer)
    throw Error();
  socket.write(data + "\n");
}

type Active = { owner: Owner; session: SessionBinding; rpc: ToolRpc; abort: AbortController };
export async function adapter(catalogId: string, tools: McpDeclaration[], builtin = false) {
  const dir = mkdtempSync("/tmp/ag-mcp-"),
    path = join(dir, "s"),
    key = randomBytes(32).toString("base64url");
  const sockets = new Set<Socket>();
  let active: Active | undefined,
    closed = false;
  const server = createServer((socket) => {
    if (closed || sockets.size >= 8) return socket.destroy();
    sockets.add(socket);
    const calls = new Map<string, AbortController>();
    socket.on("close", () => {
      sockets.delete(socket);
      for (const call of calls.values()) call.abort();
    });
    lines(socket, (data) => {
      const { id, key: credential, request: r } = inbound.parse(data);
      if (credential !== key || closed) return socket.destroy();
      if (r.method === "cancel") {
        calls.get(id)?.abort();
        return;
      }
      const respond = (value: McpResult) => {
        if (socket.destroyed) return;
        try {
          send(socket, { id, value });
        } catch {
          socket.destroy();
        }
      };
      if (r.method === "list") {
        const page: McpDeclaration[] = [];
        let bytes = 1024;
        for (const tool of tools.slice(r.offset)) {
          bytes += Buffer.byteLength(JSON.stringify(tool)) + 1;
          if (bytes > limit) break;
          page.push(tool);
        }
        const next = r.offset + page.length;
        return respond({ kind: "page", tools: page, next: next < tools.length ? next : null });
      }
      const prompt = active,
        tool = tools.find((t) => t.name === r.name);
      if (!prompt || !tool || calls.has(id) || calls.size >= mcpLimits.concurrent)
        return respond({ kind: "failure", reason: "denied" });
      const abort = new AbortController();
      calls.set(id, abort);
      void prompt
        .rpc(
          {
            method: "mcp.call",
            params: {
              owner: prompt.owner,
              session: prompt.session,
              catalogId,
              handle: tool.handle,
              arguments: r.arguments,
            },
          },
          AbortSignal.any([prompt.abort.signal, abort.signal]),
          builtin ? r.progressId : undefined,
        )
        .then(
          (value) => respond(prompt === active ? value : { kind: "failure", reason: "uncertain" }),
          () => respond({ kind: "failure", reason: "uncertain" }),
        )
        .finally(() => calls.delete(id));
    });
  });
  const clear = () => {
    active?.abort.abort();
    active = undefined;
  };
  const close = () => {
    if (closed) return;
    closed = true;
    clear();
    for (const socket of sockets) socket.destroy();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    server.listen(path);
    await once(server, "listening");
  } catch (error) {
    close();
    throw error;
  }
  return {
    channel: { socket: path, key },
    descriptor: descriptor({ socket: path, key }),
    activate(owner: Owner, session: SessionBinding, rpc: ToolRpc) {
      clear();
      if (!closed) active = { owner, session, rpc, abort: new AbortController() };
    },
    clear,
    close,
  };
}
export type Adapter = Awaited<ReturnType<typeof adapter>>;

export async function runAdapter() {
  const path = process.env.GATEWAY_MCP_SOCKET,
    key = process.env.GATEWAY_MCP_KEY;
  if (!path || !key) throw Error();
  const socket = connect(path);
  const pending = new Map<string, (result: McpResult) => void>();
  socket.once("close", () => process.exit(0));
  process.stdin.once("end", () => socket.destroy());
  lines(socket, (data) => {
    const { id, value } = reply.parse(data);
    pending.get(id)?.(value);
  });
  await once(socket, "connect");
  const exchange = async (request: z.infer<typeof inbound>["request"], signal: AbortSignal) => {
    if (pending.size >= mcpLimits.concurrent || signal.aborted) throw Error();
    const id = randomUUID();
    return new Promise<McpResult>((resolve, reject) => {
      const cancel = () => {
        pending.delete(id);
        try {
          send(socket, { id, key, request: { method: "cancel" } });
        } catch {
          socket.destroy();
        }
        reject(Error());
      };
      send(socket, { id, key, request });
      pending.set(id, (result) => {
        signal.removeEventListener("abort", cancel);
        pending.delete(id);
        resolve(result);
      });
      signal.addEventListener("abort", cancel, { once: true });
    });
  };
  const server = new Server({ name: "gateway", version: "1" }, { capabilities: { tools: {} } });
  server.setRequestHandler("tools/list", async ({ params }, ctx) => {
    const page = await exchange(
      { method: "list", offset: Number(params?.cursor ?? 0) },
      ctx.mcpReq.signal,
    );
    if (page.kind !== "page") throw Error();
    return {
      tools: page.tools.map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
      nextCursor: page.next?.toString(),
    };
  });
  server.setRequestHandler("tools/call", async ({ params }, ctx) => {
    const value = await exchange(
      {
        method: "call",
        name: params.name,
        arguments: params.arguments ?? {},
        progressId: z.uuidv4().safeParse(params._meta?.["gateway/progress"]).data,
      },
      ctx.mcpReq.signal,
    );
    if (value.kind === "result")
      return { content: value.content, structuredContent: value.structuredContent };
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text:
            value.kind === "failure" && value.reason === "uncertain"
              ? "Outcome unknown. Check the service before retrying."
              : value.kind === "failure" && value.reason === "denied"
                ? "Permission denied."
                : "Tool failed.",
        },
      ],
    };
  });
  await server.connect(
    new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: limit }),
  );
}
