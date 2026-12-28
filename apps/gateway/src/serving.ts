import { createServer } from "node:http";
import type { Server } from "node:http";
import type { Duplex } from "node:stream";
import { performance } from "node:perf_hooks";
import { HEALTH_PATH, HEALTH_BODY, REVISION_PATH } from "@agent-gateway/gateway-probes";
import type { GatewayResources } from "@agent-gateway/admin-ui/build";
import type { AdministrativeConfig } from "./configuration.ts";
import {
  createRegistrationHandler,
  handleRegistryAdmin,
  rawField,
  registryRoutes,
} from "./registry-http.ts";
import type { RegistryStore } from "./registry-store.ts";
import type { IssuerState } from "./enrollment-crypto.ts";
import { createAgentIngress } from "./agent-ingress.ts";
import {
  channelAdminRoutes,
  createChannelAccessHandler,
  handleChannelAdmin,
} from "./channel-http.ts";
import type { ChannelStore } from "./registry-store.ts";

export function createGatewayServer(options: {
  revision: string;
  resources: GatewayResources;
  admin: AdministrativeConfig | null;
  coordinator: {
    verify(token: string, signal?: AbortSignal): Promise<{ isCurrent(): boolean } | null>;
    shutdown(): void;
  } | null;
  storageMode: "configured" | "diskless";
  isStopping: () => boolean;
  registration?: { origin: string; store: RegistryStore; issuer: IssuerState };
  channel?: { host: string; store: ChannelStore };
}): Server {
  const {
    revision,
    resources,
    admin,
    coordinator,
    storageMode,
    isStopping,
    registration,
    channel,
  } = options;
  const adminPaths = new Set([...Object.keys(resources), "/api/admin/status"]);
  const register = registration ? createRegistrationHandler(registration) : null;
  const accessCheck = channel ? createChannelAccessHandler(channel.store) : null;
  const agentIngress = registration
    ? createAgentIngress({
        authority: registration.origin.slice("https://".length),
        issuerCertificatePem: registration.issuer.issuerCertificatePem,
        store: registration.store,
        stopping: isStopping,
      })
    : null;
  const connections = new WeakMap<Duplex, AbortController>();
  const agentSockets = new Set<Duplex>();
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
      if (
        request.method === "POST" &&
        request.url === "/api/channel/access/check" &&
        channel &&
        accessCheck
      ) {
        response.setHeader("Cache-Control", "no-store");
        if (rawField(request, "host") !== channel.host) {
          if (!request.complete) {
            request.pause();
            response.shouldKeepAlive = false;
          }
          response.statusCode = 404;
          response.end();
          return;
        }
        const controller = new AbortController();
        const deadline = performance.now() + 5000;
        const disconnect = () => controller.abort();
        response.once("close", disconnect);
        const timer = setTimeout(() => controller.abort(), 5000);
        const signal = AbortSignal.any([
          controller.signal,
          connections.get(request.socket)?.signal ?? controller.signal,
        ]);
        try {
          await accessCheck(request, response, signal, deadline, isStopping);
        } finally {
          clearTimeout(timer);
          response.off("close", disconnect);
        }
        return;
      }
      if (request.method === "POST" && request.url === "/api/agent/events" && agentIngress) {
        await agentIngress.post(
          request,
          response,
          connections.get(request.socket)?.signal ?? AbortSignal.abort(),
        );
        return;
      }
      const registry = !!registration && registryRoutes.has(`${request.method} ${request.url}`);
      const channelAdmin = !!channel && channelAdminRoutes.has(`${request.method} ${request.url}`);
      const agent =
        !!registration && request.method === "POST" && request.url === "/api/agent/register";
      if (
        !agent &&
        !registry &&
        !channelAdmin &&
        (request.method !== "GET" || !request.url || !adminPaths.has(request.url))
      ) {
        if (channel) {
          response.setHeader("Cache-Control", "no-store");
          if (!request.complete) {
            request.pause();
            response.shouldKeepAlive = false;
          }
        }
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
      const timer =
        registry || channelAdmin
          ? setTimeout(() => {
              controller.abort();
              if (registry) response.destroy();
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
        if (!response.destroyed && !response.writableEnded) {
          if (channelAdmin && !isStopping()) {
            response.statusCode = 503;
            response.end();
          } else response.destroy();
        }
        return;
      }
      if (verified?.isCurrent() !== true) {
        if (timer) clearTimeout(timer);
        response.off("close", disconnect);
        if (registry || channelAdmin) response.shouldKeepAlive = false;
        response.statusCode = 403;
        response.end();
        return;
      }
      if (channelAdmin && channel) {
        try {
          await handleChannelAdmin({
            request,
            response,
            signal,
            current: verified,
            adminHost: admin.host,
            store: channel.store,
            deadline,
            stopping: isStopping,
          });
        } finally {
          if (timer) clearTimeout(timer);
          response.off("close", disconnect);
        }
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
            onAgentDisabled: (agentId) => agentIngress?.disable(agentId),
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
        request.url === "/" && resource.contentType.startsWith("text/html")
          ? resource.body.replace(
              "<html",
              `<html${registration ? ' data-registry="enabled"' : ""}${channel ? ' data-channels="enabled"' : ""}`,
            )
          : resource.body,
      );
    }
  });
  server.on("connection", (socket) => {
    const controller = new AbortController();
    connections.set(socket, controller);
    socket.once("close", () => controller.abort());
  });
  server.on("upgrade", (request, socket, head) => {
    if (isStopping()) {
      socket.destroy();
      return;
    }
    agentSockets.add(socket);
    socket.once("close", () => agentSockets.delete(socket));
    if (agentIngress)
      agentIngress.upgrade(
        request,
        socket,
        head,
        connections.get(socket)?.signal ?? AbortSignal.abort(),
      );
    else
      socket.end(
        "HTTP/1.1 404 Not Found\r\nCache-Control: no-store\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
      );
  });
  server.on("agent-shutdown", () => {
    agentIngress?.shutdown();
    for (const socket of agentSockets) socket.destroy();
  });
  server.once("close", () => agentIngress?.shutdown());
  // Preserve the parser byte cap while retaining every raw header field.
  server.maxHeadersCount = 0;
  return server;
}
