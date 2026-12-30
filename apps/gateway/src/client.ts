import {
  agentApi,
  agentResults,
  needsRevision,
  api,
  failures,
  type Creation,
  type Daemon,
} from "./contract";
import {
  agentCode,
  AgentError,
  type AgentMethod,
  type AgentResult,
  type AgentParams,
} from "@agent-gateway/protocol";

export class DaemonNotFound extends Error {}

async function request<T>(
  route: { method: string; status: number; result: { parse(value: unknown): T } },
  path: string,
  body?: Creation,
) {
  const response = await fetch(path, {
    method: route.method,
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (response.status === 404 && (await response.json()).error?.code === failures[404].code)
    throw new DaemonNotFound(failures[404].message);
  if (response.status !== route.status) throw Error("Management request failed");
  return route.result.parse(response.status === 204 ? undefined : await response.json());
}

async function agents<M extends AgentMethod>(
  daemonId: string,
  method: M,
  params: AgentParams<M>,
): Promise<AgentResult<M>> {
  const route = agentApi[method];
  let path = route.path.replace("{daemonId}", encodeURIComponent(daemonId));
  if ("agentId" in params) path = path.replace("{agentId}", encodeURIComponent(params.agentId));
  if (needsRevision(method) && "revision" in params)
    path += "?revision=" + encodeURIComponent(params.revision);
  const body =
    "input" in route && "selection" in params
      ? route.input.parse({
          ...(method === "agents.add" && { agentId: params.agentId }),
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
      const code = agentCode.safeParse(data?.error?.code);
      throw new AgentError(
        code.success
          ? code.data
          : route.method === "GET"
            ? "daemon_unavailable"
            : "outcome_unknown",
      );
    }
    return agentResults[method].parse(data) as AgentResult<M>;
  } catch (error) {
    if (error instanceof AgentError) throw error;
    throw new AgentError(route.method === "GET" ? "daemon_unavailable" : "outcome_unknown");
  }
}

export const client = {
  agents,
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
