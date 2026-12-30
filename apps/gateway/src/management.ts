import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isIPv4 } from "node:net";
import { ZodError } from "zod";
import { asset } from "./assets";
import { snapshots } from "./events";
import { openapi } from "./openapi";
import { api, failures, maxBodyBytes } from "./contract";
import type { Daemons } from "./daemons";
import { GatewayError } from "./store";

export function loopback(address: string) {
  const ipv4 = address.replace(/^::ffff:/i, "");
  return address === "::1" || (isIPv4(ipv4) && ipv4.startsWith("127."));
}

function trusted(req: IncomingMessage) {
  const { host, origin } = req.headers;
  if (!host || !/^(?:[\w.-]+|\[[\da-f:]+\])(?::\d{1,5})?$/i.test(host)) return false;
  const url = URL.parse("http://" + host);
  if (!url || (origin !== undefined && origin !== url.origin)) return false;
  if (!loopback(req.socket.localAddress ?? "")) return true;
  return url.hostname === "localhost" || url.hostname === "[::1]" || loopback(url.hostname);
}

class InvalidBody extends Error {}

async function readJson(req: IncomingMessage) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers["content-type"] ?? ""))
    throw new InvalidBody();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) throw new InvalidBody();
    chunks.push(chunk);
  }
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    ) as unknown;
  } catch {
    throw new InvalidBody();
  }
}

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
}

export function management(daemons: Daemons) {
  const streams = snapshots(daemons);
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    function fail(status: keyof typeof failures) {
      json(res, status, { error: failures[status] });
    }
    try {
      if (!trusted(req)) return fail(403);
      const path = req.url?.split("?")[0] ?? "";
      if (req.method === api.events.method && path === api.events.path)
        return streams.subscribe(res);
      if (req.method === api.list.method && path === api.list.path)
        return json(res, api.list.status, daemons.list());
      if (req.method === api.create.method && path === api.create.path)
        return json(res, api.create.status, daemons.create(await readJson(req)));
      const prefix = api.detail.path.split("{")[0];
      if (req.method === api.detail.method && path.startsWith(prefix))
        return json(res, api.detail.status, daemons.detail(path.slice(prefix.length)));
      if (req.method === "GET" && path === "/api/v1/openapi.json") return json(res, 200, openapi);
      if (req.method === "GET" && (await asset(path, res))) return;
      json(res, 404, { error: { code: "not_found", message: "Unknown route." } });
    } catch (error) {
      if (error instanceof InvalidBody || error instanceof ZodError) return fail(400);
      if (error instanceof GatewayError && error.category === "identityMismatch") return fail(404);
      fail(500);
    }
  });
  return Object.assign(server, { endStreams: () => streams.close() });
}
