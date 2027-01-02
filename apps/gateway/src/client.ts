import type { NewServer, EditServer, Connect, Replace } from "./mcp/contract";
import type { DebugEvent } from "./debug-contract";
import type { ModelLookup, NewProvider, EditProvider, NewKey, EditKey } from "./provider-contract";
import { assignmentConflict } from "./telegram/policy";
import { ManagementError, DaemonNotFound } from "./client-errors";
import {
  resources,
  mcpSnapshot,
  mcpTurnChange,
  type Snapshot,
  type QueuedMessage,
  historyFailures,
  type AgentInput,
  type AgentEdit,
  type Metadata,
  type Filters,
} from "./resources";
import {
  runtimeApi,
  runtimeResults,
  needsRevision,
  api,
  failures,
  type Creation,
  type Daemon,
} from "./contract";
import {
  runtimeCode,
  RuntimeError,
  type RuntimeMethod,
  type RuntimeResult,
  type RuntimeParams,
} from "@agent-gateway/protocol";

export { ManagementError, DaemonNotFound };

async function request<T>(
  route: { method: string; status: number; result: { parse(value: unknown): T } },
  path: string,
  body?: object,
  duplicateStatus?: number,
) {
  const response = await fetch(path, {
    method: route.method,
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (response.status !== route.status && response.status !== duplicateStatus) {
    const error = (await response.json()).error;
    const code = error?.code;
    if (response.status === 404 && code === failures[404].code)
      throw new DaemonNotFound(failures[404].message);
    if (
      typeof code === "string" &&
      Object.hasOwn(historyFailures, code) &&
      (code !== "timeout" || path.includes("/mcp/"))
    )
      throw new ManagementError(
        code,
        historyFailures[code as keyof typeof historyFailures][1],
        code === "telegram_assignment_conflict"
          ? assignmentConflict.safeParse(error.conflict).data
          : undefined,
      );
    const runtime = runtimeCode.safeParse(code);
    if (runtime.success) throw new RuntimeError(runtime.data);
    throw new ManagementError("internal_error", "Management request failed.");
  }
  return route.result.parse(response.status === 204 ? undefined : await response.json());
}

async function runtimes<M extends RuntimeMethod>(
  daemonId: string,
  method: M,
  params: RuntimeParams<M>,
): Promise<RuntimeResult<M>> {
  const route = runtimeApi[method];
  let path = route.path.replace("{daemonId}", encodeURIComponent(daemonId));
  if ("runtimeId" in params)
    path = path.replace("{runtimeId}", encodeURIComponent(params.runtimeId));
  if (needsRevision(method) && "revision" in params)
    path += "?revision=" + encodeURIComponent(params.revision);
  const body =
    "input" in route && "selection" in params
      ? route.input.parse({
          ...(method === "runtimes.add" && { runtimeId: params.runtimeId }),
          selection: params.selection,
        })
      : undefined;
  try {
    const response = await fetch(path, {
      method: route.method,
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = await response.json();
    if (response.status !== route.status) {
      const code = runtimeCode.safeParse(data?.error?.code);
      throw new RuntimeError(
        code.success
          ? code.data
          : route.method === "GET"
            ? "daemon_unavailable"
            : "outcome_unknown",
      );
    }
    return runtimeResults[method].parse(data) as RuntimeResult<M>;
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError(route.method === "GET" ? "daemon_unavailable" : "outcome_unknown");
  }
}

function path(template: string, id: string, itemId = "", permissionId = "") {
  return template
    .replace("{providerId}", encodeURIComponent(id))
    .replace("{keyId}", encodeURIComponent(itemId))
    .replace("{botId}", encodeURIComponent(id))
    .replace("{conversationId}", encodeURIComponent(id))
    .replace("{turnId}", encodeURIComponent(itemId))
    .replace("{requestId}", encodeURIComponent(itemId))
    .replace("{permissionId}", encodeURIComponent(permissionId));
}
function connectionPath(template: string, agentId: string, botId = "", discoveryId = "") {
  return template
    .replace("{agentId}", encodeURIComponent(agentId))
    .replace("{botId}", encodeURIComponent(botId))
    .replace("{discoveryId}", encodeURIComponent(discoveryId));
}
export const client = {
  listMcpServers: () => request(resources.listMcpServers, resources.listMcpServers.path),
  getMcpServer: (serverId: string) =>
    request(
      resources.getMcpServer,
      resources.getMcpServer.path.replace("{serverId}", encodeURIComponent(serverId)),
    ),
  createMcpServer: (input: NewServer) =>
    request(resources.createMcpServer, resources.createMcpServer.path, input),
  editMcpServer: (serverId: string, input: EditServer) =>
    request(
      resources.editMcpServer,
      resources.editMcpServer.path.replace("{serverId}", encodeURIComponent(serverId)),
      input,
    ),
  deleteMcpServer: (serverId: string, revision: string) =>
    request(
      resources.deleteMcpServer,
      resources.deleteMcpServer.path.replace("{serverId}", encodeURIComponent(serverId)) +
        "?revision=" +
        encodeURIComponent(revision),
    ),
  checkMcpServer: (serverId: string, revision: string) =>
    request(
      resources.checkMcpServer,
      resources.checkMcpServer.path.replace("{serverId}", encodeURIComponent(serverId)),
      { revision },
    ),
  refreshMcpTools: (serverId: string, revision: string) =>
    request(
      resources.refreshMcpTools,
      resources.refreshMcpTools.path.replace("{serverId}", encodeURIComponent(serverId)),
      { revision },
    ),
  getMcpTools: (serverId: string) =>
    request(
      resources.getMcpTools,
      resources.getMcpTools.path.replace("{serverId}", encodeURIComponent(serverId)),
    ),
  listMcpConnections: (agentId: string) =>
    request(
      resources.listMcpConnections,
      resources.listMcpConnections.path.replace("{agentId}", encodeURIComponent(agentId)),
    ),
  connectMcp: (agentId: string, input: Connect) =>
    request(
      resources.connectMcp,
      resources.connectMcp.path.replace("{agentId}", encodeURIComponent(agentId)),
      input,
    ),
  getMcpConnection: (agentId: string, serverId: string) =>
    request(
      resources.getMcpConnection,
      resources.getMcpConnection.path
        .replace("{agentId}", encodeURIComponent(agentId))
        .replace("{serverId}", encodeURIComponent(serverId)),
    ),
  editMcpConnection: (agentId: string, serverId: string, input: Replace) =>
    request(
      resources.editMcpConnection,
      resources.editMcpConnection.path
        .replace("{agentId}", encodeURIComponent(agentId))
        .replace("{serverId}", encodeURIComponent(serverId)),
      input,
    ),
  disconnectMcp: (agentId: string, serverId: string, revision: string) =>
    request(
      resources.disconnectMcp,
      resources.disconnectMcp.path
        .replace("{agentId}", encodeURIComponent(agentId))
        .replace("{serverId}", encodeURIComponent(serverId)) +
        "?revision=" +
        encodeURIComponent(revision),
    ),
  listProviders: () => request(resources.listProviders, resources.listProviders.path),
  getProvider: (id: string) => request(resources.getProvider, path(resources.getProvider.path, id)),
  createProvider: (input: NewProvider) =>
    request(resources.createProvider, resources.createProvider.path, input),
  updateProvider: (id: string, input: EditProvider) =>
    request(resources.updateProvider, path(resources.updateProvider.path, id), input),
  deleteProvider: (id: string) =>
    request(resources.deleteProvider, path(resources.deleteProvider.path, id)),
  listProviderModels: (id: string, input: ModelLookup) =>
    request(resources.listProviderModels, path(resources.listProviderModels.path, id), input),
  listProviderKeys: (id: string) =>
    request(resources.listProviderKeys, path(resources.listProviderKeys.path, id)),
  getProviderKey: (id: string, key: string) =>
    request(resources.getProviderKey, path(resources.getProviderKey.path, id, key)),
  createProviderKey: (id: string, input: NewKey) =>
    request(resources.createProviderKey, path(resources.createProviderKey.path, id), input),
  updateProviderKey: (id: string, key: string, input: EditKey) =>
    request(resources.updateProviderKey, path(resources.updateProviderKey.path, id, key), input),
  deleteProviderKey: (id: string, key: string) =>
    request(resources.deleteProviderKey, path(resources.deleteProviderKey.path, id, key)),
  worktreeGateway: async (signal: AbortSignal) => {
    const res = await fetch("/api/v1/openapi.json", { signal });
    if (!res.ok) throw Error("Cannot determine launch modes.");
    const spec = await res.json();
    const mode =
      spec.paths[api.create.path].post.requestBody.content["application/json"].schema.properties
        .mode;
    if (mode.const === "run") return true;
    if (mode.enum?.includes("setup")) return false;
    throw Error("Unknown launch modes.");
  },
  telegramAudit: (id: string) =>
    request(resources.telegramAudit, path(resources.telegramAudit.path, id)),
  getDirectory: () => request(resources.getDirectory, resources.getDirectory.path),
  startDirectoryDiscovery: (botId: string, input: import("./resources").DirectoryRequest) =>
    request(
      resources.startDirectoryDiscovery,
      connectionPath(resources.startDirectoryDiscovery.path, "", botId),
      input,
    ),
  getDirectoryDiscovery: (botId: string, id: string) =>
    request(
      resources.getDirectoryDiscovery,
      connectionPath(resources.getDirectoryDiscovery.path, "", botId, id),
    ),
  cancelDirectoryDiscovery: (botId: string, id: string) =>
    request(
      resources.cancelDirectoryDiscovery,
      connectionPath(resources.cancelDirectoryDiscovery.path, "", botId, id),
    ),
  confirmDirectoryDiscovery: (botId: string, id: string, revision: number) =>
    request(
      resources.confirmDirectoryDiscovery,
      connectionPath(resources.confirmDirectoryDiscovery.path, "", botId, id),
      { revision },
    ),
  startDiscovery: (
    agentId: string,
    botId: string,
    kind: import("./resources").Discovery["kind"],
    revision: number,
  ) =>
    request(
      resources.startDiscovery,
      connectionPath(resources.startDiscovery.path, agentId, botId),
      { kind, revision },
    ),
  getDiscovery: (agentId: string, botId: string, id: string) =>
    request(
      resources.getDiscovery,
      connectionPath(resources.getDiscovery.path, agentId, botId, id),
    ),
  cancelDiscovery: (agentId: string, botId: string, id: string) =>
    request(
      resources.cancelDiscovery,
      connectionPath(resources.cancelDiscovery.path, agentId, botId, id),
    ),
  checkBot: (id: string) => request(resources.checkBot, path(resources.checkBot.path, id)),
  listBots: () => request(resources.listBots, resources.listBots.path),
  rotateManagedToken: (id: string, revision: number, managerRevision: number) =>
    request(resources.rotateManagedToken, path(resources.rotateManagedToken.path, id), {
      revision,
      managerRevision,
    }),
  getBotManagement: () => request(resources.getBotManagement, resources.getBotManagement.path),
  setManagementMode: (id: string, revision: number, managerMode: boolean) =>
    request(resources.setManagementMode, path(resources.setManagementMode.path, id), {
      revision,
      managerMode,
    }),
  startManagedRequest: (id: string, input: import("./resources").ManagedStart) =>
    request(resources.startManagedRequest, path(resources.startManagedRequest.path, id), input),
  getManagedRequest: (id: string, requestId: string) =>
    request(resources.getManagedRequest, path(resources.getManagedRequest.path, id, requestId)),
  cancelManagedRequest: (id: string, requestId: string) =>
    request(
      resources.cancelManagedRequest,
      path(resources.cancelManagedRequest.path, id, requestId),
    ),
  confirmManagedRequest: (
    id: string,
    requestId: string,
    input: import("./resources").ManagedConfirmation,
  ) =>
    request(
      resources.confirmManagedRequest,
      path(resources.confirmManagedRequest.path, id, requestId),
      input,
    ),
  getBot: (id: string) => request(resources.getBot, path(resources.getBot.path, id)),
  createBot: (token: string) => request(resources.createBot, resources.createBot.path, { token }),
  editBot: (id: string, input: import("./resources").BotEdit) =>
    request(resources.editBot, path(resources.editBot.path, id), input),
  getAssignments: (botId: string) =>
    request(resources.getAssignments, path(resources.getAssignments.path, botId)),
  listConnections: (agentId: string) =>
    request(resources.listConnections, connectionPath(resources.listConnections.path, agentId)),
  createConnection: (agentId: string, botId: string, revision: number) =>
    request(resources.createConnection, connectionPath(resources.createConnection.path, agentId), {
      botId,
      revision,
    }),
  getConnection: (agentId: string, botId: string) =>
    request(resources.getConnection, connectionPath(resources.getConnection.path, agentId, botId)),
  editConnection: (agentId: string, botId: string, input: import("./resources").ConnectionEdit) =>
    request(
      resources.editConnection,
      connectionPath(resources.editConnection.path, agentId, botId),
      input,
    ),
  deleteConnection: (agentId: string, botId: string, revision: number) =>
    request(
      resources.deleteConnection,
      connectionPath(resources.deleteConnection.path, agentId, botId) + "?revision=" + revision,
    ),
  checkConnection: (agentId: string, botId: string) =>
    request(
      resources.checkConnection,
      connectionPath(resources.checkConnection.path, agentId, botId),
    ),
  deleteBot: (id: string) => request(resources.deleteBot, path(resources.deleteBot.path, id)),
  enqueueMessage: (id: string, message: QueuedMessage) =>
    request(resources.enqueueMessage, path(resources.enqueueMessage.path, id), message),
  removeQueuedMessage: (id: string, requestId: string) =>
    request(resources.removeQueuedMessage, path(resources.removeQueuedMessage.path, id, requestId)),
  resumeQueue: (id: string, requestId: string) =>
    request(resources.resumeQueue, path(resources.resumeQueue.path, id, requestId)),
  submitTurn: (id: string, requestId: string, text: string) =>
    request(
      resources.submitTurn,
      path(resources.submitTurn.path, id),
      resources.submitTurn.input.parse({ requestId, text }),
      200,
    ),
  listTurns: (id: string) => request(resources.listTurns, path(resources.listTurns.path, id)),
  getTurn: (id: string, turnId: string) =>
    request(resources.getTurn, path(resources.getTurn.path, id, turnId)),
  continueTurn: (id: string, turnId: string) =>
    request(resources.continueTurn, path(resources.continueTurn.path, id, turnId), {
      freshContext: true,
    }),
  cancelTurn: (id: string, turnId: string) =>
    request(resources.cancelTurn, path(resources.cancelTurn.path, id, turnId)),
  decidePermission: (id: string, turnId: string, permissionId: string, optionId: string) =>
    request(
      resources.decidePermission,
      path(resources.decidePermission.path, id, turnId, permissionId),
      { optionId },
    ),
  watchDebug(id: string, receive: (event: DebugEvent) => void, interrupted: () => void) {
    let source: EventSource | undefined,
      retry: ReturnType<typeof setTimeout> | undefined,
      closed = false;
    function connect() {
      if (closed) return;
      const current = new EventSource(path(resources.conversationDebug.path, id));
      source = current;
      let sequence = 0;
      function reset() {
        if (source !== current) return;
        current.close();
        source = undefined;
        interrupted();
        if (!closed) retry = setTimeout(connect, 1500);
      }
      for (const type of ["status", "context", "exchange", "gap"]) {
        current.addEventListener(type, (event: MessageEvent<string>) => {
          if (source !== current) return;
          try {
            const data = resources.conversationDebug.result.parse(JSON.parse(event.data));
            if (data.conversationId !== id || data.type !== type || data.sequence !== sequence + 1)
              return reset();
            sequence = data.sequence;
            if (data.type === "status" && data.status === "unavailable") {
              current.close();
              source = undefined;
            }
            receive(data);
          } catch {
            reset();
          }
        });
      }
      current.onerror = reset;
    }
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      source?.close();
      source = undefined;
    };
  },
  watchConversation(id: string, receive: (data: Snapshot) => void, failed: () => void) {
    let source: EventSource,
      retry: ReturnType<typeof setTimeout>,
      closed = false;
    function connect() {
      clearTimeout(retry);
      source?.close();
      if (closed) return;
      const current = (source = new EventSource(
        path(resources.conversationEvents.path, id) + "?include=mcp",
      ));
      let cursor: number | undefined;
      function reset() {
        if (closed || source !== current) return;
        current.close();
        failed();
        retry = setTimeout(connect, 1000);
      }
      for (const kind of ["snapshot", "turn"]) {
        current.addEventListener(kind, (event: MessageEvent<string>) => {
          if (closed || source !== current) return;
          try {
            const data = (kind === "snapshot" ? mcpSnapshot : mcpTurnChange).parse(
              JSON.parse(event.data),
            );
            if (
              data.conversationId !== id ||
              data.conversation.conversationId !== id ||
              data.turns.some((t) => t.conversationId !== id)
            )
              return reset();
            if (kind === "turn") {
              if (cursor !== undefined && data.cursor <= cursor) return;
              if (cursor === undefined || data.cursor !== cursor + 1) return reset();
            }
            cursor = data.cursor;
            receive(data);
          } catch {
            reset();
          }
        });
      }
      current.onerror = reset;
    }
    connect();
    window.addEventListener("focus", connect);
    return () => {
      closed = true;
      clearTimeout(retry);
      source.close();
      window.removeEventListener("focus", connect);
    };
  },
  sendMessage: (id: string, text: string) =>
    request(
      resources.sendMessage,
      resources.sendMessage.path.replace("{conversationId}", encodeURIComponent(id)),
      resources.sendMessage.input.parse({ text }),
    ),
  listConversations: (filters: Filters = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters))
      if (value !== undefined) query.set(key, String(value));
    return request(
      resources.listConversations,
      resources.listConversations.path + (query.size ? "?" + query : ""),
    );
  },
  createConversation: (agentId: string) =>
    request(resources.createConversation, resources.createConversation.path, { agentId }),
  getConversation: (id: string) =>
    request(
      resources.getConversation,
      resources.getConversation.path.replace("{conversationId}", encodeURIComponent(id)),
    ),
  updateConversation: (id: string, edit: Metadata) =>
    request(
      resources.updateConversation,
      resources.updateConversation.path.replace("{conversationId}", encodeURIComponent(id)),
      resources.updateConversation.input.parse(edit),
    ),
  listAgents: () => request(resources.listAgents, resources.listAgents.path),
  getAgent: (id: string) =>
    request(
      resources.getAgent,
      resources.getAgent.path.replace("{agentId}", encodeURIComponent(id)),
    ),
  createAgent: (input: AgentInput) =>
    request(
      resources.createAgent,
      resources.createAgent.path,
      resources.createAgent.input.parse(input),
    ),
  editAgent: (id: string, input: AgentEdit) =>
    request(
      resources.editAgent,
      resources.editAgent.path.replace("{agentId}", encodeURIComponent(id)),
      resources.editAgent.input.parse(input),
    ),
  deleteAgent: (id: string) =>
    request(
      resources.deleteAgent,
      resources.deleteAgent.path.replace("{agentId}", encodeURIComponent(id)),
    ),
  runtimes,
  watch(snapshot: (daemons: Daemon[]) => void, failed: () => void) {
    let source: EventSource;
    let retry: ReturnType<typeof setTimeout>;
    function connect() {
      source = new EventSource(api.events.path);
      source.addEventListener(api.events.event, (event: MessageEvent<string>) => {
        try {
          snapshot(api.events.result.parse(JSON.parse(event.data)).daemons);
        } catch {
          failed();
        }
      });
      source.onerror = () => {
        failed();
        // EventSource retries network loss itself, but stops on an HTTP error.
        if (source.readyState === EventSource.CLOSED) retry = setTimeout(connect, 3000);
      };
    }
    connect();
    return () => {
      clearTimeout(retry);
      source.close();
    };
  },
  list: () => request(api.list, api.list.path),
  detail: (daemonId: string) =>
    request(api.detail, api.detail.path.replace("{daemonId}", encodeURIComponent(daemonId))),
  delete: (daemonId: string) =>
    request(api.delete, api.delete.path.replace("{daemonId}", encodeURIComponent(daemonId))),
  create: (input: Creation) => request(api.create, api.create.path, api.create.input.parse(input)),
};
