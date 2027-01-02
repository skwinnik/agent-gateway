import { readDirectory } from "./telegram/directory";
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from "node:http";
import { isIPv4 } from "node:net";
import { ZodError } from "zod";
import { account } from "./telegram/bots";
import { check } from "./telegram/readiness";
import { asset } from "./assets";
import { Coordinator } from "./coordinator";
import { debugStream, snapshots, conversationStreams } from "./events";
import { openapi, worktreeOpenapi } from "./openapi";
import { api, failures, maxBodyBytes, runtimeApi, runtimeMethods, needsRevision } from "./contract";
import {
  RuntimeError,
  effectiveRuntimeId,
  piId,
  runtimeFailures,
  revision,
  maxRuntimeBody,
} from "@agent-gateway/protocol";
import type { RemoteCall, ListModels } from "./remote";
import type { Daemons } from "./daemons";
import { GatewayError, type Store } from "./store";
import { Bindings } from "./bindings";
import { HistoryError } from "./history";
import { eventQuery, filters, historyFailures, resources, resourceId } from "./resources";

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

async function readJson(req: IncomingMessage, limit = maxBodyBytes) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers["content-type"] ?? ""))
    throw new InvalidBody();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      if (limit === maxRuntimeBody) throw new RuntimeError("too_large");
      throw new InvalidBody();
    }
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

const routes = runtimeMethods.map((method) => {
  const route = runtimeApi[method];
  return {
    method,
    route,
    pattern: new RegExp(
      "^" + route.path.replace("{daemonId}", "([^/]+)").replace("{runtimeId}", "([^/]+)") + "$",
    ),
  };
});

const resourceRoutes = (Object.keys(resources) as (keyof typeof resources)[]).map((operation) => {
  const route = resources[operation];
  return {
    operation,
    route,
    pattern: new RegExp("^" + route.path.replace(/\{(\w+)\}/g, "(?<$1>[^/]+)") + "$"),
  };
});

function demoReply(text: string) {
  const count = Array.from(text).length;
  return `**Simulated reply**\n\nReceived ${count} character${count === 1 ? "" : "s"}. This demo saved your message without contacting the daemon or running a model.`;
}

export function management(
  daemons: Daemons,
  store: Store,
  remote: { call: RemoteCall; listModels: ListModels },
  sessions = new Coordinator(store, (id) => !!daemons.registration(id)),
  dashboard?: RequestListener,
) {
  const { history } = store;
  const bindings = new Bindings(daemons, store.history, remote.call);
  const streams = snapshots(daemons);
  const chats = conversationStreams(store, sessions);
  const daemonChanged = daemons.onChange;
  daemons.onChange = () => {
    daemonChanged?.();
    chats.refresh();
  };
  sessions.changed = () => chats.refresh();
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
      if (dashboard && path !== "/api" && !path.startsWith("/api/")) return dashboard(req, res);
      for (const { operation, route, pattern } of resourceRoutes) {
        if (req.method !== route.method) continue;
        const match = pattern.exec(path);
        if (!match) continue;
        const query = new URLSearchParams(req.url?.slice(path.length));
        const deletingMcp = operation === "deleteMcpServer" || operation === "disconnectMcp";
        if (
          operation !== "listConversations" &&
          operation !== "conversationEvents" &&
          operation !== "deleteConnection" &&
          !deletingMcp &&
          query.size
        )
          throw new InvalidBody();
        if (deletingMcp && query.size !== 1) throw new InvalidBody();
        const serverId = match.groups?.serverId ? resourceId.parse(match.groups.serverId) : "";
        if (
          !("input" in route) &&
          (req.headers["transfer-encoding"] || Number(req.headers["content-length"] ?? 0) > 0)
        )
          throw new InvalidBody();
        const id = match[1] ? resourceId.parse(match[1]) : "";
        const keyId = match.groups?.keyId ? resourceId.parse(match.groups.keyId) : "";
        const botId = match.groups?.botId ? resourceId.parse(match.groups.botId) : "";
        const managedId = match.groups?.requestId ? resourceId.parse(match.groups.requestId) : "";
        const agentId = match.groups?.agentId ? resourceId.parse(match.groups.agentId) : "";
        const discoveryId = match.groups?.discoveryId
          ? resourceId.parse(match.groups.discoveryId)
          : "";
        const body =
          "input" in route
            ? await readJson(req, "maxBytes" in route ? route.maxBytes : maxBodyBytes)
            : undefined;
        const turnId = route.path.includes("{turnId}") ? resourceId.parse(match[2]) : "";
        switch (operation) {
          case "listMcpServers":
            return json(res, 200, { servers: store.mcp.list() });
          case "createMcpServer":
            return json(res, 201, store.mcp.create(resources.createMcpServer.input.parse(body)));
          case "getMcpServer":
            return json(res, 200, store.mcp.get(serverId));
          case "editMcpServer":
            return json(
              res,
              200,
              store.mcp.edit(serverId, resources.editMcpServer.input.parse(body)),
            );
          case "deleteMcpServer":
            store.mcp.remove(serverId, resourceId.parse(query.get("revision")));
            res.writeHead(204).end();
            return;
          case "checkMcpServer":
          case "refreshMcpTools":
            return json(
              res,
              200,
              await store.mcp.check(
                serverId,
                resources[operation].input.parse(body).revision,
                operation === "refreshMcpTools",
              ),
            );
          case "getMcpTools":
            return json(res, 200, store.mcp.catalog(serverId));
          case "listMcpConnections":
            return json(res, 200, { connections: store.mcp.connections(agentId) });
          case "connectMcp": {
            const input = resources.connectMcp.input.parse(body);
            return json(res, 201, store.mcp.save(agentId, input.serverId, input));
          }
          case "getMcpConnection":
            return json(res, 200, store.mcp.connection(agentId, serverId));
          case "editMcpConnection":
            return json(
              res,
              200,
              store.mcp.save(agentId, serverId, resources.editMcpConnection.input.parse(body)),
            );
          case "disconnectMcp":
            store.mcp.disconnect(agentId, serverId, resourceId.parse(query.get("revision")));
            res.writeHead(204).end();
            return;
          case "listProviders":
            return json(res, 200, { providers: store.providers.list() });
          case "getProvider":
            return json(res, 200, store.providers.get(id));
          case "createProvider":
            return json(
              res,
              201,
              store.providers.create(resources.createProvider.input.parse(body)),
            );
          case "updateProvider":
            return json(
              res,
              200,
              store.providers.edit(id, resources.updateProvider.input.parse(body)),
            );
          case "deleteProvider":
            store.providers.remove(id);
            res.writeHead(204).end();
            return;
          case "listProviderModels": {
            const input = resources.listProviderModels.input.parse(body);
            daemons.detail(input.daemonId);
            store.providers.validate({ providerId: id, keyId: input.keyId });
            const reply = await remote.listModels(input.daemonId, () =>
              store.providers.lookup(id, input.keyId),
            );
            if ("error" in reply) {
              const code = reply.error.data;
              if (code === "provider_auth_failed" || code === "provider_models_unavailable")
                throw new HistoryError(code);
              throw new RuntimeError(code);
            }
            return json(res, 200, reply.result);
          }
          case "listProviderKeys":
            return json(res, 200, { keys: store.providers.keys(id) });
          case "getProviderKey":
            return json(res, 200, store.providers.getKey(id, keyId));
          case "createProviderKey":
            return json(
              res,
              201,
              store.providers.createKey(id, resources.createProviderKey.input.parse(body)),
            );
          case "updateProviderKey":
            return json(
              res,
              200,
              store.providers.editKey(id, keyId, resources.updateProviderKey.input.parse(body)),
            );
          case "deleteProviderKey":
            store.providers.removeKey(id, keyId);
            res.writeHead(204).end();
            return;
          case "rotateManagedToken": {
            const { revision, managerRevision } = resources[operation].input.parse(body);
            return json(
              res,
              200,
              account(await store.bots.rotateToken(botId, revision, managerRevision)),
            );
          }
          case "getBotManagement":
            store.bots.requests.expire();
            return json(res, 200, {
              accounts: store.bots.list().map((b) => store.bots.managers.entry(b.botId)),
            });
          case "setManagementMode": {
            const { revision, managerMode } = resources.setManagementMode.input.parse(body);
            return json(res, 200, await store.bots.managers.mode(botId, revision, managerMode));
          }
          case "startManagedRequest":
            return json(
              res,
              201,
              await store.bots.requests.start(
                botId,
                resources.startManagedRequest.input.parse(body),
              ),
            );
          case "getManagedRequest":
            return json(res, 200, store.bots.requests.get(botId, managedId));
          case "cancelManagedRequest":
            store.bots.requests.cancel(botId, managedId);
            res.writeHead(204).end();
            return;
          case "confirmManagedRequest":
            return json(
              res,
              201,
              account(
                await store.bots.requests.confirm(
                  botId,
                  managedId,
                  resources.confirmManagedRequest.input.parse(body),
                ),
              ),
            );
          case "telegramAudit":
            return json(res, 200, store.routes.audit(id));
          case "getDirectory":
            return json(res, 200, readDirectory(store.bots.db));
          case "startDirectoryDiscovery":
            return json(
              res,
              201,
              store.bots.discovery.startDirectory(
                botId,
                resources.startDirectoryDiscovery.input.parse(body),
              ),
            );
          case "getDirectoryDiscovery":
            return json(res, 200, store.bots.discovery.getDirectory(botId, discoveryId));
          case "cancelDirectoryDiscovery":
            store.bots.discovery.cancelDirectory(botId, discoveryId);
            res.writeHead(204).end();
            return;
          case "confirmDirectoryDiscovery":
            return json(
              res,
              200,
              store.bots.discovery.confirmDirectory(
                botId,
                discoveryId,
                resources.confirmDirectoryDiscovery.input.parse(body).revision,
              ),
            );
          case "startDiscovery":
            return json(
              res,
              201,
              store.bots.discovery.start(botId, {
                agentId,
                ...resources.startDiscovery.input.parse(body),
              }),
            );
          case "getDiscovery":
            return json(res, 200, store.bots.discovery.get(agentId, botId, discoveryId));
          case "cancelDiscovery":
            store.bots.discovery.cancel(agentId, botId, discoveryId);
            res.writeHead(204).end();
            return;
          case "checkBot":
            return json(res, 200, await check(store.bots, botId));
          case "checkConnection":
            return json(res, 200, await check(store.bots, botId, agentId));
          case "listBots":
            return json(res, 200, { bots: store.bots.list().map(account) });
          case "getBot":
            return json(res, 200, account(store.bots.get(botId)));
          case "createBot":
            return json(
              res,
              201,
              account(await store.bots.create(resources.createBot.input.parse(body).token)),
            );
          case "editBot":
            return json(
              res,
              200,
              account(await store.bots.edit(botId, resources.editBot.input.parse(body))),
            );
          case "getAssignments":
            return json(res, 200, store.bots.summary(botId));
          case "listConnections":
            return json(res, 200, { connections: store.bots.listConnections(agentId) });
          case "createConnection": {
            const input = resources.createConnection.input.parse(body);
            store.bots.connect(agentId, input.botId, input.revision);
            return json(res, 201, store.bots.connection(agentId, input.botId));
          }
          case "getConnection":
            return json(res, 200, store.bots.connection(agentId, botId));
          case "editConnection":
            store.bots.update(agentId, botId, resources.editConnection.input.parse(body));
            return json(res, 200, store.bots.connection(agentId, botId));
          case "deleteConnection": {
            const value = query.get("revision");
            if (
              query.size !== 1 ||
              !value ||
              !/^[1-9]\d*$/.test(value) ||
              !Number.isSafeInteger(Number(value))
            )
              throw new InvalidBody();
            store.bots.disconnect(agentId, botId, Number(value));
            res.writeHead(204).end();
            return;
          }
          case "deleteBot":
            store.bots.remove(botId);
            res.writeHead(204).end();
            return;
          case "enqueueMessage":
            sessions.enqueue(id, resources.enqueueMessage.input.parse(body));
            res.writeHead(204).end();
            return;
          case "removeQueuedMessage":
            store.turns.removeQueued(id, resourceId.parse(match[2]));
            res.writeHead(204).end();
            return;
          case "resumeQueue":
            return json(res, 202, sessions.resumeQueue(id, resourceId.parse(match[2])));
          case "submitTurn": {
            const { requestId, text } = resources.submitTurn.input.parse(body);
            const { created, turn } = sessions.submit(id, requestId, text);
            return json(res, created ? 202 : 200, turn);
          }
          case "listTurns": {
            const { snapshot } = history.conversation(id);
            const queue = store.turns.queue(id);
            return json(res, 200, {
              ...(queue.length && { queue }),
              turns: store.turns.list(id),
              availability: sessions.availability(snapshot.daemonId),
            });
          }
          case "getTurn":
            return json(res, 200, store.turns.view(store.turns.scoped(id, turnId)));
          case "continueTurn":
            resources.continueTurn.input.parse(body);
            return json(res, 202, sessions.confirm(id, turnId));
          case "decidePermission":
            return json(
              res,
              202,
              sessions.decide(
                id,
                turnId,
                resourceId.parse(match[3]),
                resources.decidePermission.input.parse(body).optionId,
              ),
            );
          case "cancelTurn":
            return json(res, 202, store.turns.cancel(id, turnId));
          case "conversationDebug":
            return debugStream(sessions, id, res);
          case "conversationEvents": {
            if (query.size > 1) throw new InvalidBody();
            const { include } = eventQuery.parse(Object.fromEntries(query));
            return chats.subscribe(id, res, include);
          }
          case "sendMessage":
            return json(
              res,
              route.status,
              history.send(id, resources.sendMessage.input.parse(body).text, demoReply),
            );
          case "listConversations": {
            if (new Set(query.keys()).size !== query.size) throw new InvalidBody();
            const { archived, ...rest } = filters.parse(Object.fromEntries(query));
            return json(res, route.status, {
              conversations: history.conversations({ ...rest, archived: archived === "true" }),
            });
          }
          case "createConversation":
            return json(
              res,
              route.status,
              history.createConversation(resources.createConversation.input.parse(body).agentId),
            );
          case "getConversation":
            return json(res, route.status, history.conversation(id));
          case "updateConversation":
            return json(
              res,
              route.status,
              history.updateConversation(id, resources.updateConversation.input.parse(body)),
            );
          case "listAgents":
            return json(res, route.status, { agents: history.agents() });
          case "getAgent":
            return json(res, route.status, history.agent(id));
          case "createAgent":
            return json(
              res,
              route.status,
              await bindings.create(resources.createAgent.input.parse(body)),
            );
          case "editAgent":
            return json(
              res,
              route.status,
              await bindings.edit(id, resources.editAgent.input.parse(body)),
            );
          case "deleteAgent":
            history.deleteAgent(id);
            res.writeHead(route.status).end();
            return;
        }
      }
      if (req.method === api.events.method && path === api.events.path)
        return streams.subscribe(res);
      if (req.method === api.list.method && path === api.list.path)
        return json(res, api.list.status, daemons.list());
      if (req.method === api.create.method && path === api.create.path)
        return json(res, api.create.status, daemons.create(await readJson(req)));
      const prefix = api.detail.path.split("{")[0];
      for (const { method, route, pattern } of routes) {
        if (req.method !== route.method) continue;
        const match = pattern.exec(path);
        if (!match) continue;
        const { daemonId } = daemons.detail(match[1]);
        const query = new URLSearchParams(req.url?.slice(path.length));
        if (query.size !== (needsRevision(method) ? 1 : 0))
          throw new RuntimeError("invalid_request");
        let runtimeId: string | undefined;
        if (match[2]) {
          try {
            runtimeId = effectiveRuntimeId.parse(decodeURIComponent(match[2]));
          } catch {
            throw new RuntimeError("invalid_request");
          }
        }
        const params = {
          ...(runtimeId && { runtimeId }),
          ...(needsRevision(method) && { revision: revision.parse(query.get("revision")) }),
          ...("input" in route && route.input.parse(await readJson(req, maxRuntimeBody))),
        };
        if (
          !("input" in route) &&
          (req.headers["transfer-encoding"] || Number(req.headers["content-length"] ?? 0) > 0)
        )
          throw new RuntimeError("invalid_request");
        if (needsRevision(method) && params.runtimeId === piId)
          throw new RuntimeError("runtime_read_only");
        const value = await bindings.runtime(daemonId, method, params);
        return json(res, route.status, value);
      }
      if (path.startsWith(prefix)) {
        const id = path.slice(prefix.length);
        if (req.method === api.detail.method)
          return json(res, api.detail.status, daemons.detail(id));
        if (req.method === api.delete.method) {
          daemons.delete(id);
          res.writeHead(api.delete.status).end();
          return;
        }
      }
      if (req.method === "GET" && path === "/api/v1/openapi.json")
        return json(res, 200, daemons.worktree ? worktreeOpenapi() : openapi);
      if (req.method === "GET" && (await asset(path, res))) return;
      json(res, 404, { error: { code: "not_found", message: "Unknown route." } });
    } catch (error) {
      if (error instanceof HistoryError)
        return json(res, historyFailures[error.code][0], {
          error: { code: error.code, message: error.message, conflict: error.conflict },
        });
      if (error instanceof RuntimeError)
        return json(res, runtimeFailures[error.code][0], {
          error: { code: error.code, message: error.message },
        });
      if (error instanceof InvalidBody || error instanceof ZodError) {
        if (/^\/api\/v1\/(agents|conversations|gateways|providers)\b/.test(req.url ?? ""))
          return json(res, 400, {
            error: { code: "invalid_request", message: "Check the ID, query and JSON fields." },
          });
        if (req.url?.includes("/runtime"))
          return json(res, 400, {
            error: { code: "invalid_request", message: runtimeFailures.invalid_request[1] },
          });
        return fail(400);
      }
      if (error instanceof GatewayError && error.category === "identityMismatch") return fail(404);
      fail(500);
    }
  });
  let closed = false;
  function endStreams() {
    if (closed) return;
    closed = true;
    streams.close();
    chats.close();
    sessions.close();
  }
  server.once("close", endStreams);
  return Object.assign(server, { endStreams });
}
