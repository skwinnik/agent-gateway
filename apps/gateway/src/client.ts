import {
  resources,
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

export class ManagementError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export class DaemonNotFound extends Error {}

async function request<T>(
  route: { method: string; status: number; result: { parse(value: unknown): T } },
  path: string,
  body?: object,
) {
  const response = await fetch(path, {
    method: route.method,
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (response.status !== route.status) {
    const code = (await response.json()).error?.code;
    if (response.status === 404 && code === failures[404].code)
      throw new DaemonNotFound(failures[404].message);
    if (typeof code === "string" && Object.hasOwn(historyFailures, code))
      throw new ManagementError(code, historyFailures[code as keyof typeof historyFailures][1]);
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

export const client = {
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
