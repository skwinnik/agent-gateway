import { createServer, type IncomingHttpHeaders } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { NewServer } from "./contract";

export const readTool = {
  name: "read",
  description: "Read a task",
  inputSchema: {
    type: "object" as const,
    properties: { id: { type: "string" } },
    required: ["id"],
  },
};
export async function fixture() {
  const requests: {
    method: string;
    params: Record<string, unknown>;
    headers: IncomingHttpHeaders;
  }[] = [];
  const state = {
    requests,
    stream: false,
    modern: false,
    status: 200,
    version: "2025-11-25",
    page: async (_cursor?: string): Promise<unknown> => ({ tools: [readTool] }),
    call: async (): Promise<unknown> => ({ content: [{ type: "text", text: "Done" }] }),
  };
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const { id, method, params } = JSON.parse(body);
    requests.push({ method, params, headers: req.headers });
    if (state.status !== 200) {
      res.writeHead(state.status, { Location: "/untrusted" }).end("private-error");
      return;
    }
    const capabilities = { tools: {} };
    const reply = (result: unknown, error?: unknown) => {
      if (state.modern && result)
        result = { ...result, resultType: "complete", ttlMs: 0, cacheScope: "private" };
      const text = JSON.stringify({ jsonrpc: "2.0", id, result, error });
      if (state.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write("event: message\ndata: " + text.slice(0, 20));
        res.end(text.slice(20) + "\n\n");
      } else res.writeHead(200, { "content-type": "application/json" }).end(text);
    };
    if (method === "server/discover") {
      if (state.modern) reply({ supportedVersions: ["2026-07-28"], capabilities });
      else reply(undefined, { code: -32601, message: "Initialize first" });
    } else if (method === "initialize") {
      res.setHeader("Mcp-Session-Id", "session");
      reply({
        protocolVersion: state.version,
        capabilities,
        serverInfo: { name: "fixture", version: "1" },
      });
    } else if (method === "tools/list") reply(await state.page(params?.cursor));
    else if (method === "tools/call") reply(await state.call());
    else res.writeHead(202).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const settings: NewServer = {
    name: "Tasks",
    url: "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/mcp",
    auth: "bearer",
    token: "private-token",
    headers: [{ name: "X-Key", value: "$KEY-literal" }],
  };
  return Object.assign(state, {
    settings,
    close() {
      server.close();
      server.closeAllConnections();
    },
  });
}
