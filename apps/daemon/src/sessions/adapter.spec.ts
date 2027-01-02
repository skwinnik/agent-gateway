import { randomUUID as uuid } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { test, expect, vi } from "vite-plus/test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { adapter } from "./adapter";
import type { ToolRpc } from "./tool-channel";

test("isolates real stdio clients, authenticates the socket, and reaps helpers outside the checkout", async () => {
  const catalogId = uuid(),
    tool = { name: "Tasks_read", handle: uuid(), inputSchema: { type: "object" as const } };
  const first = await adapter(catalogId, [tool]),
    second = await adapter(uuid(), []);
  const { command, args, env } = first.descriptor;
  const path = env[0].value;
  const clients: Client[] = [];
  const start = async (key: string) => {
    const client = new Client({ name: "fixture", version: "1" }, { logger: {} });
    clients.push(client);
    const transport = new StdioClientTransport({
      command,
      args,
      cwd: "/tmp",
      env: { GATEWAY_MCP_SOCKET: path, GATEWAY_MCP_KEY: key },
      stderr: "ignore",
    });
    await client.connect(transport, { timeout: 3000 });
    return { client, transport };
  };
  try {
    expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
    expect(args.join(" ")).not.toContain(env[1].value);
    for (const key of ["invalid", second.descriptor.env[1].value]) {
      const { client } = await start(key);
      await expect(client.listTools()).rejects.toThrow();
    }
    const { client, transport } = await start(env[1].value);
    expect((await client.listTools()).tools).toEqual([
      { name: tool.name, inputSchema: tool.inputSchema },
    ]);
    const call = () => client.callTool({ name: tool.name, arguments: { x: 1 } });
    expect((await call()).isError).toBe(true);
    const owner = {
      daemonId: uuid(),
      instanceId: uuid(),
      generation: 1,
      turnId: uuid(),
      conversationId: uuid(),
      environmentRevision: 1,
    };
    const session = { bindingId: uuid(), sessionId: "session" };
    const rpc = vi
      .fn<ToolRpc>()
      .mockResolvedValue({ kind: "result", content: [{ type: "text", text: "success" }] });
    first.activate(owner, session, rpc);
    expect((await call()).content).toEqual([{ type: "text", text: "success" }]);
    expect(rpc.mock.calls[0][0]).toEqual({
      method: "mcp.call",
      params: { owner, session, catalogId, handle: tool.handle, arguments: { x: 1 } },
    });
    first.clear();
    expect((await call()).isError).toBe(true);
    expect(rpc).toHaveBeenCalledOnce();
    const pid = transport.pid!;
    first.close();
    expect(existsSync(path)).toBe(false);
    await expect
      .poll(() => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      })
      .toBe(false);
  } finally {
    first.close();
    second.close();
    await Promise.all(clients.map((c) => c.close()));
  }
});
