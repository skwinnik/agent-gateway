import { createServer } from "node:http";
import type { Server } from "node:http";
import type { Socket } from "node:net";
import { performance } from "node:perf_hooks";
import { HEALTH_PATH, HEALTH_BODY, REVISION_PATH } from "@agent-gateway/gateway-probes";
import type { GatewayResources } from "@agent-gateway/admin-ui/build";
import type { AdministrativeConfig } from "./configuration.ts";
import type { createAdministrativeCoordinator } from "./administrative-coordinator.ts";
import {
  createRegistrationHandler,
  handleRegistryAdmin,
  rawField,
  registryRoutes,
} from "./registry-http.ts";
import type { RegistryStore } from "./registry-store.ts";
import type { IssuerState } from "./enrollment-crypto.ts";

export function createGatewayServer(options: {
  revision: string;
  resources: GatewayResources;
  admin: AdministrativeConfig | null;
  coordinator: ReturnType<typeof createAdministrativeCoordinator> | null;
  storageMode: "configured" | "diskless";
  isStopping: () => boolean;
  registration?: { origin: string; store: RegistryStore; issuer: IssuerState };
}): Server {
  const { revision, resources, admin, coordinator, storageMode, isStopping, registration } =
    options;
  const adminPaths = new Set([...Object.keys(resources), "/api/admin/status"]);
  const register = registration ? createRegistrationHandler(registration) : null;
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
      const registry = !!registration && registryRoutes.has(`${request.method} ${request.url}`);
      const agent =
        !!registration && request.method === "POST" && request.url === "/api/agent/register";
      if (
        !agent &&
        !registry &&
        (request.method !== "GET" || !request.url || !adminPaths.has(request.url))
      ) {
        response.statusCode = 404;
        response.end();
        return;
      }
      response.setHeader("Cache-Control", "no-store");
      if (agent) {
        if (rawField(request, "host") !== registration?.origin.slice("https://".length)) {
          response.statusCode = 404;
          response.end();
          return;
        }
        const controller = new AbortController();
        const deadline = performance.now() + 5000;
        const disconnect = () => controller.abort();
        response.once("close", disconnect);
        const timer = setTimeout(() => {
          controller.abort();
          response.destroy();
        }, 5000);
        const signal = AbortSignal.any([
          controller.signal,
          connections.get(request.socket)?.signal ?? controller.signal,
        ]);
        try {
          await register?.(request, response, signal, deadline, isStopping);
        } finally {
          clearTimeout(timer);
          response.off("close", disconnect);
        }
        return;
      }
      if (!admin || rawField(request, "host") !== admin.host) {
        response.statusCode = 404;
        response.end();
        return;
      }
      const token = rawField(request, "cf-access-jwt-assertion");
      const controller = new AbortController();
      const deadline = performance.now() + 5000;
      const disconnect = () => controller.abort();
      response.once("close", disconnect);
      const timer = registry
        ? setTimeout(() => {
            controller.abort();
            response.destroy();
          }, 5000)
        : undefined;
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
      if (
        isStopping() ||
        signal.aborted ||
        performance.now() >= deadline ||
        response.destroyed ||
        response.writableEnded
      ) {
        if (timer) clearTimeout(timer);
        response.off("close", disconnect);
        if (!response.destroyed && !response.writableEnded) response.destroy();
        return;
      }
      if (verified?.isCurrent() !== true) {
        if (timer) clearTimeout(timer);
        response.off("close", disconnect);
        if (registry) response.shouldKeepAlive = false;
        response.statusCode = 403;
        response.end();
        return;
      }
      if (registry && registration) {
        try {
          await handleRegistryAdmin({
            request,
            response,
            signal,
            current: verified,
            adminHost: admin.host,
            agentOrigin: registration.origin,
            store: registration.store,
            deadline,
            stopping: isStopping,
          });
        } finally {
          if (timer) clearTimeout(timer);
          response.off("close", disconnect);
        }
        return;
      }
      if (timer) clearTimeout(timer);
      response.off("close", disconnect);
      const resource =
        request.url === "/api/admin/status"
          ? statusResource
          : Object.entries(resources).find(([path]) => path === request.url)?.[1];
      if (!resource) {
        response.statusCode = 404;
        response.end();
        return;
      }
      response.setHeader("Content-Type", resource.contentType);
      response.end(
        registration && request.url === "/" && resource.contentType.startsWith("text/html")
          ? resource.body.replace("<html", '<html data-registry="enabled"')
          : resource.body,
      );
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
