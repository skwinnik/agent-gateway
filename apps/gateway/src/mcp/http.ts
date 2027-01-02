import { lookup } from "node:dns";
import { mcpResult, type McpResult } from "@agent-gateway/protocol";
import { Worker } from "node:worker_threads";
import { Agent, fetch } from "undici";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { HistoryError } from "../history";
import { mcpTool, newServer, safeHost, type McpTool, type NewServer } from "./contract";

export async function validateTools(tools: McpTool[], signal: AbortSignal, args?: unknown) {
  signal.throwIfAborted();
  const entry = import.meta.url.endsWith(".ts") ? "../validate-mcp.ts" : "./validate-mcp.mjs";
  const worker = new Worker(new URL(entry, import.meta.url), {
    workerData: { tools, args },
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 96 },
  });
  let stop: () => void = () => {};
  const result = new Promise<boolean>((resolve) => {
    stop = () => resolve(false);
    worker.once("error", stop).once("exit", stop).once("message", resolve);
    signal.addEventListener("abort", stop, { once: true });
  });
  try {
    return await result;
  } finally {
    signal.removeEventListener("abort", stop);
    void worker.terminate();
  }
}

export function checkedAddress(address: string) {
  return safeHost(
    new URL("http://" + (address.includes(":") ? "[" + address + "]" : address)).hostname,
  );
}
function dispatcher() {
  return new Agent({
    connect: {
      autoSelectFamily: false,
      lookup(host, options, done) {
        lookup(host, { ...options, all: true }, (error, addresses) => {
          if (error || !addresses.length || !addresses.every((a) => checkedAddress(a.address))) {
            done(error ?? new Error("Unsafe MCP destination"), "", 0);
            return;
          }
          const { address, family } = addresses[0];
          done(null, address, family);
        });
      },
    },
  });
}

export function containsSecret(settings: NewServer, data: unknown) {
  const values = (settings.headers ?? []).map((h) => h.value);
  if (settings.token) values.push(settings.token);
  function visit(item: unknown, depth: number): boolean {
    if (depth > 64) return true;
    if (typeof item === "string") return values.some((value) => item.includes(value));
    return (
      !!item &&
      typeof item === "object" &&
      Object.entries(item).some(([k, v]) => visit(k, depth + 1) || visit(v, depth + 1))
    );
  }
  return visit(data, 0);
}

async function exchange<T>(
  settings: NewServer,
  signal: AbortSignal,
  run: (client: Client) => Promise<T>,
  dispatch?: () => void,
) {
  if (!newServer.safeParse(settings).success) throw new HistoryError("invalid_request");
  const url = new URL(settings.url),
    agent = dispatcher();
  const client = new Client(
    { name: "agent-gateway", version: "1" },
    {
      logger: {},
      versionNegotiation: { mode: "auto", probe: { maxRetries: 0 } },
      enforceStrictCapabilities: true,
    },
  );
  let remaining = 1024 * 1024,
    denied = false;
  const transport = new StreamableHTTPClientTransport(url, {
    redirectPolicy: "follow",
    requestInit: { redirect: "error" },
    onInsufficientScope: "throw",
    fetch: async (target, init) => {
      // Do not open the optional unsolicited event stream or follow server-provided destinations.
      if (init?.method === "GET") return new Response(null, { status: 405 });
      if (new URL(target).href !== url.href || init?.method !== "POST") throw new Error();
      if (typeof init.body !== "string") throw new Error();
      const headers = new Headers(init.headers);
      for (const field of settings.headers ?? []) headers.set(field.name, field.value);
      if (settings.token) headers.set("Authorization", "Bearer " + settings.token);
      const request = {
        method: "POST",
        body: init.body,
        headers: Object.fromEntries(headers),
        dispatcher: agent,
        signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
        redirect: "error" as const,
      };
      signal.throwIfAborted();
      const method = JSON.parse(init.body).method;
      if (method === "tools/call") {
        if (!dispatch) throw Error();
        dispatch();
        dispatch = undefined;
      } else if (
        !["initialize", "server/discover", "notifications/initialized", "tools/list"].includes(
          method,
        )
      )
        throw Error();
      const response = await fetch(url, request);
      if (response.status === 401 || response.status === 403) denied = true;
      if (response.status >= 300 && response.status < 400) throw new Error();
      const stream = (response.body as unknown as ReadableStream<Uint8Array> | null)?.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            remaining -= chunk.byteLength;
            if (remaining < 0) throw new Error();
            controller.enqueue(chunk);
          },
        }),
      );
      return new Response(stream, {
        status: response.status,
        headers: Object.fromEntries(response.headers),
      });
    },
  });
  try {
    await client.connect(transport, { signal, timeout: 15000 });
    if (!client.getServerCapabilities()?.tools || denied) throw new Error();
    const result = await run(client);
    signal.throwIfAborted();
    if (containsSecret(settings, result)) throw new Error();
    return result;
  } catch {
    throw new HistoryError(
      signal.aborted ? "timeout" : denied ? "mcp_auth_failed" : "mcp_unavailable",
    );
  } finally {
    await client.close().catch(() => {});
    await agent.destroy();
  }
}

export function discover(settings: NewServer, timeout = 15000) {
  const signal = AbortSignal.timeout(timeout);
  return exchange(settings, signal, async (client) => {
    const tools: McpTool[] = [],
      names = new Set<string>(),
      cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      if (cursors.size >= 64) throw new Error();
      const page = await client.request(
        { method: "tools/list", params: cursor === undefined ? {} : { cursor } },
        { signal },
      );
      if (containsSecret(settings, page)) throw new Error();
      for (const { name, description, inputSchema } of page.tools) {
        const tool = mcpTool.parse({ name, description, inputSchema });
        if (
          names.has(name) ||
          tools.length >= 1024 ||
          Buffer.byteLength(JSON.stringify(tool)) > 240 * 1024
        )
          throw new Error();
        names.add(name);
        tools.push(tool);
      }
      cursor = page.nextCursor;
      if (cursor !== undefined) {
        if (cursors.has(cursor)) throw new Error();
        cursors.add(cursor);
      }
    } while (cursor !== undefined);
    if (tools.length && !(await validateTools(tools, signal))) throw new Error();
    return tools;
  });
}

export async function invoke(
  settings: NewServer,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  check: () => void,
): Promise<McpResult> {
  let sent = false;
  try {
    return await exchange(
      settings,
      signal,
      async (client) => {
        const result = await client.request(
          { method: "tools/call", params: { name, arguments: args } },
          { signal },
        );
        if (
          result.isError ||
          containsSecret(settings, result) ||
          Buffer.byteLength(JSON.stringify(result)) > 192 * 1024
        )
          return { kind: "failure", reason: "failed" } as const;
        const safe = mcpResult.safeParse({
          kind: "result",
          content: result.content,
          structuredContent: result.structuredContent,
        });
        return safe.success ? safe.data : ({ kind: "failure", reason: "failed" } as const);
      },
      () => {
        check();
        sent = true;
      },
    );
  } catch {
    return { kind: "failure", reason: sent ? "uncertain" : "unavailable" };
  }
}
