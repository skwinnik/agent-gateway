import { api, type Creation, type Daemon } from "./contract";

async function request<T>(
  route: { method: string; status: number; result: { parse(value: unknown): T } },
  path: string,
  body?: Creation,
) {
  const response = await fetch(path, {
    method: route.method,
    ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (response.status !== route.status) throw Error("Management request failed");
  return route.result.parse(await response.json());
}

export const client = {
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
  create: (input: Creation) => request(api.create, api.create.path, api.create.input.parse(input)),
};
