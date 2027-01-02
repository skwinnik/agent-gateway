import { useCallback, useState } from "react";
import { ChevronDown, Plug, Plus } from "lucide-react";
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  SearchInput,
  Select,
} from "@agent-gateway/ui-kit";
import { useResource } from "../hooks/use-resource";
import { client, ManagementError } from "../client";
import { mcpLink, links } from "../navigation";
import { LoadFailure, TableSkeleton } from "./loading";
import type { Connection, Level, McpServer } from "../mcp/contract";

type Action =
  | { kind: "Connect"; servers: McpServer[] }
  | { kind: "Edit access" | "Disconnect"; server: McpServer; connection: Connection };
const choices = [
  { value: "disabled", label: "Disabled" },
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
] satisfies { value: Level; label: string }[];
export function AgentMcp({ agentId }: { agentId: string }) {
  return <Assignments key={agentId} agentId={agentId} />;
}
function Assignments({ agentId }: { agentId: string }) {
  const [action, show] = useState<Action>();
  const source = useResource(
    useCallback(async () => {
      const [{ servers }, { connections }] = await Promise.all([
        client.listMcpServers(),
        client.listMcpConnections(agentId),
      ]);
      return { servers, connections };
    }, [agentId]),
  );
  const { connections = [], servers = [] } = source.data ?? {};
  const remaining = servers.filter((s) => !connections.some((c) => c.serverId === s.serverId));
  return (
    <section aria-label="Integrations" className="grid min-w-0 grid-cols-1 gap-3">
      <div className="flex min-h-9 flex-wrap items-center justify-end gap-2">
        <Button
          disabled={!source.data || source.loading}
          onClick={() => show({ kind: "Connect", servers: remaining })}
        >
          <Plus />
          Connect
        </Button>
      </div>
      {source.failed ? (
        <LoadFailure retry={source.reload}>Could not load MCP connections.</LoadFailure>
      ) : !source.data ? (
        <TableSkeleton label="MCP connections" />
      ) : !connections.length ? (
        <EmptyState
          title="No MCP servers connected"
          icon={<Plug className="size-7 text-primary" />}
        >
          Connect a server to choose which tools this agent can use.
        </EmptyState>
      ) : (
        connections.map((connection) => {
          const server = servers.find((s) => s.serverId === connection.serverId);
          if (!server || server.revision !== connection.serverRevision)
            return (
              <LoadFailure key={connection.serverId} retry={source.reload}>
                Server settings changed.
              </LoadFailure>
            );
          return (
            <article
              key={server.serverId}
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
            >
              <div className="min-w-0 space-y-1 wrap-anywhere">
                <a href={mcpLink(server.serverId)} className="font-semibold hover:underline">
                  {server.name}
                </a>
                <dl className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                  {choices.map((c) => (
                    <div key={c.value} className="flex items-baseline gap-1.5">
                      <dt className="text-muted-foreground">{c.label}</dt>
                      <dd className="font-semibold whitespace-nowrap tabular-nums">
                        {connection.access.filter((a) => a.level === c.value).length}
                      </dd>
                    </div>
                  ))}
                </dl>
                {server.freshness === "stale" && (
                  <p className="text-label text-amber-800">Stale list</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => show({ kind: "Edit access", server, connection })}
                >
                  Edit access
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => show({ kind: "Disconnect", server, connection })}
                >
                  Disconnect
                </Button>
              </div>
            </article>
          );
        })
      )}
      {action && (
        <AssignmentDialog
          agentId={agentId}
          action={action}
          close={() => show(undefined)}
          reload={source.reload}
        />
      )}
    </section>
  );
}
function AssignmentDialog({
  agentId,
  action,
  close,
  reload,
}: {
  agentId: string;
  action: Action;
  close: () => void;
  reload: () => Promise<void>;
}) {
  const [selected, select] = useState<string>();
  const [busy, working] = useState(false),
    [error, fail] = useState<string>();
  const server =
    action.kind === "Connect" ? action.servers.find((s) => s.serverId === selected) : action.server;
  const disconnect = action.kind === "Disconnect";
  function reset() {
    close();
    void reload();
  }
  async function save(access: Connection["access"]) {
    if (!server || busy) return;
    working(true);
    fail(undefined);
    const { serverId, revision: serverRevision, catalogRevision } = server;
    const input = { serverRevision, catalogRevision, access };
    try {
      if (action.kind === "Connect") await client.connectMcp(agentId, { serverId, ...input });
      else if (action.kind === "Disconnect")
        await client.disconnectMcp(agentId, serverId, action.connection.revision);
      else
        await client.editMcpConnection(agentId, serverId, {
          revision: action.connection.revision,
          ...input,
        });
      reset();
    } catch (e) {
      fail(
        e instanceof ManagementError
          ? e.message
          : "Could not save access. Reload to check the current settings.",
      );
      working(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto text-sm wrap-anywhere sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {action.kind === "Connect"
              ? "Connect MCP server"
              : action.kind === "Disconnect"
                ? `Disconnect ${action.server.name}?`
                : `Edit access to ${action.server.name}`}
          </DialogTitle>
          <DialogDescription>
            {disconnect
              ? "This agent loses access immediately. Other agents and chat history are unaffected."
              : "Allow runs without Gateway review. Ask requires approval for every call. Start a new chat if additional tools are missing."}
          </DialogDescription>
        </DialogHeader>
        {action.kind === "Connect" &&
          (action.servers.length ? (
            <Select
              label="MCP server"
              placeholder="Choose server"
              value={selected}
              disabled={busy}
              options={action.servers.map((s) => ({
                value: s.serverId,
                label: s.name,
                detail: s.url,
              }))}
              onChange={(v) => {
                select(v);
                fail(undefined);
              }}
            />
          ) : (
            <p>
              No other servers available.{" "}
              <a className="font-medium text-primary underline" href={links.mcp.href}>
                Add an MCP server
              </a>
            </p>
          ))}
        {error && (
          <LoadFailure className="m-0 sm:mx-0" retryLabel="Reload" retry={reset}>
            {error}
          </LoadFailure>
        )}
        {!disconnect && server ? (
          <AccessEditor
            key={server.serverId}
            server={server}
            initial={action.kind === "Connect" ? [] : action.connection.access}
            save={save}
            reload={reset}
            close={close}
            busy={busy}
          />
        ) : (
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
            {disconnect && (
              <Button variant="destructive" disabled={busy} onClick={() => void save([])}>
                Disconnect
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
function AccessEditor({
  server,
  initial,
  save,
  reload,
  close,
  busy,
}: {
  server: McpServer;
  initial: Connection["access"];
  save: (access: Connection["access"]) => Promise<void>;
  reload: () => void;
  close: () => void;
  busy: boolean;
}) {
  const { serverId } = server;
  const source = useResource(useCallback(() => client.getMcpTools(serverId), [serverId]));
  const [levels, set] = useState(() => new Map(initial.map((a) => [a.name, a.level])));
  const [query, search] = useState("");
  const tools = source.data?.tools ?? [];
  const filtered = tools.filter((t) =>
    (t.name + " " + (t.description ?? "")).toLowerCase().includes(query.trim().toLowerCase()),
  );
  function change(targets: { name: string }[], level: Level) {
    const next = new Map(levels);
    for (const tool of targets) next.set(tool.name, level);
    set(next);
  }
  if (source.failed) return <LoadFailure retry={source.reload}>Could not load tools.</LoadFailure>;
  if (!source.data) return <TableSkeleton label="MCP connections" />;
  if (source.data.catalogRevision !== server.catalogRevision)
    return (
      <LoadFailure retry={reload} retryLabel="Reload">
        The tool list changed.
      </LoadFailure>
    );
  return (
    <>
      {source.data.freshness === "stale" && (
        <Alert tone="warning">
          This tool list is stale.{" "}
          <a href={mcpLink(serverId)} className="underline">
            Review server
          </a>
        </Alert>
      )}
      {!tools.length ? (
        <p>
          No tools available.{" "}
          <a href={mcpLink(serverId)} className="underline">
            Review server
          </a>
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              className="flex-1 basis-44"
              label="Search tools"
              placeholder="Search tools"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button disabled={busy || !filtered.length} variant="outline">
                  Set access for {filtered.length} {query.trim() ? "matching" : "tools"}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {choices.map((c) => (
                  <DropdownMenuItem key={c.value} onSelect={() => change(filtered, c.value)}>
                    {c.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <ul className="max-h-[42dvh] min-w-0 divide-y overflow-y-auto rounded-md border">
            {!filtered.length && <li className="p-3 text-muted-foreground">No matching tools</li>}
            {filtered.map((t) => (
              <li
                key={t.name}
                className="grid min-w-0 gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_8rem] sm:items-center"
              >
                <div className="min-w-0">
                  <code className="font-medium">{t.name}</code>
                  <p className="text-muted-foreground">{t.description}</p>
                </div>
                <Select
                  label={"Access for " + t.name}
                  value={levels.get(t.name) ?? "disabled"}
                  disabled={busy}
                  options={choices}
                  onChange={(level) => change([t], level)}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button
          disabled={busy || source.loading}
          onClick={() =>
            void save(tools.map(({ name }) => ({ name, level: levels.get(name) ?? "disabled" })))
          }
        >
          Save
        </Button>
      </DialogFooter>
    </>
  );
}
