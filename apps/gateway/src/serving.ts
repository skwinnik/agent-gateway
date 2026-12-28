import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import type { Socket } from "node:net";
import { HEALTH_PATH, HEALTH_BODY, REVISION_PATH } from "@agent-gateway/gateway-probes";
import type { GatewayResources } from "@agent-gateway/admin-ui/build";
import type { AdministrativeConfig } from "./configuration.ts";
import type { createAdministrativeCoordinator } from "./administrative-coordinator.ts";

function rawField(request: IncomingMessage, name: string): string | undefined {
  let value;
  let count = 0;
  for (let i = 0; i < request.rawHeaders.length; i += 2) {
    if (request.rawHeaders[i]?.toLowerCase() === name) {
      count++;
      value = request.rawHeaders[i + 1];
    }
  }
  return count === 1 && value !== undefined && !value.includes(",") ? value : undefined;
}

export function createGatewayServer(options: {
  revision: string;
  resources: GatewayResources;
  admin: AdministrativeConfig | null;
  coordinator: ReturnType<typeof createAdministrativeCoordinator> | null;
  storageMode: "configured" | "diskless";
  isStopping: () => boolean;
}): Server {
  const { revision, resources, admin, coordinator, storageMode, isStopping } = options;
  const adminPaths = new Set([...Object.keys(resources), "/api/admin/status"]);
  const connections = new WeakMap<Socket, AbortController>();
  const statusResource = Object.freeze({
    contentType: "application/json; charset=utf-8",
    body: JSON.stringify({ revision, storageMode }),
  });
  const server = createServer(async (request, response) => {
    if (isStopping()) {
      response.destroy();
      return;
    }
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    if (request.method === "GET" && request.url === HEALTH_PATH) response.end(HEALTH_BODY);
    else if (request.method === "GET" && request.url === REVISION_PATH) response.end(revision);
    else {
      if (request.method !== "GET" || !request.url || !adminPaths.has(request.url)) {
        response.statusCode = 404;
        response.end();
        return;
      }
      response.setHeader("Cache-Control", "no-store");
      if (!admin || rawField(request, "host") !== admin.host) {
        response.statusCode = 404;
        response.end();
        return;
      }
      const token = rawField(request, "cf-access-jwt-assertion");
      const controller = new AbortController();
      const disconnect = () => controller.abort();
      response.once("close", disconnect);
      // Node only closes the current response on a disconnected socket;
      // queued pipelined responses must also cancel their own waiters.
      const signal = AbortSignal.any([
        controller.signal,
        connections.get(request.socket)?.signal ?? controller.signal,
      ]);
      let verified = null;
      if (token) {
        try {
          verified = await coordinator?.verify(token, signal);
        } catch {
          // Verification failures disclose no upstream details.
        }
      }
      response.removeListener("close", disconnect);
      if (isStopping() || signal.aborted || response.destroyed || response.writableEnded) return;
      const resource =
        request.url === "/api/admin/status"
          ? statusResource
          : Object.entries(resources).find(([path]) => path === request.url)?.[1];
      if (verified?.isCurrent() !== true) {
        response.statusCode = 403;
        response.end();
        return;
      }
      if (!resource) {
        response.statusCode = 404;
        response.end();
        return;
      }
      response.setHeader("Content-Type", resource.contentType);
      response.end(resource.body);
    }
  });
  server.on("connection", (socket) => {
    const controller = new AbortController();
    connections.set(socket, controller);
    socket.once("close", () => controller.abort());
  });
  // Preserve the parser byte cap while retaining every raw header field.
  server.maxHeadersCount = 0;
  return server;
}
