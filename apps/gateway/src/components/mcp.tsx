import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Bot,
  KeyRound,
  Link2,
  Plug,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
} from "@agent-gateway/ui-kit";
import { client, ManagementError } from "../client";
import { useResource } from "../hooks/use-resource";
import { mcpFailures, type McpServer } from "../mcp/contract";
import { links, mcpLink, integrationsLink } from "../navigation";
import type { Daemon } from "../contract";
import { AgentIdentity } from "./agent-identity";
import { agentStatus, AgentStatus } from "./agent-status";
import { listLabels } from "./list-labels";
import { LoadFailure, TableSkeleton } from "./loading";
import { DetailBasics } from "./detail-basics";
import { DetailNavigation } from "./detail-navigation";
import { ServerDialog, authLabels, type ServerAction } from "./mcp-dialog";

function ServerStatus({
  lastCheck,
  inTable = false,
}: {
  lastCheck: McpServer["lastCheck"];
  inTable?: boolean;
}) {
  const passed = lastCheck?.status === "ok";
  return (
    <Badge
      variant={inTable ? "inline" : "dot"}
      tone={!lastCheck ? "neutral" : passed ? "success" : "danger"}
      className="whitespace-nowrap"
    >
      {!lastCheck ? "Unchecked" : passed ? "Passed" : "Failed"}
    </Badge>
  );
}

function StaleToolsWarning({ name, inTable = false }: { name: string; inTable?: boolean }) {
  const hint = inTable
    ? "The saved tool list may be out of date. Open the server and choose Refresh tools."
    : "The list may be out of date. Choose Refresh tools.";
  return (
    <Tooltip content={hint}>
      <span className="grid size-6 place-items-center text-amber-700">
        <TriangleAlert size={16} aria-hidden />
        <span className="sr-only">Stale tool list for {name}</span>
      </span>
    </Tooltip>
  );
}

function ServerList({ servers }: { servers: McpServer[] }) {
  return (
    <Table aria-label="MCP servers">
      <TableHeader>
        <TableRow>
          <TableHead>Server</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Tools</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {servers.map(({ serverId, name, url, lastCheck, freshness, toolCount }) => (
          <TableRow key={serverId} primaryAction>
            <TableCell className="max-w-40">
              <a
                data-row-primary
                className="font-semibold hover:underline"
                href={mcpLink(serverId)}
              >
                {name}
              </a>
              <p className="text-muted-foreground">{url}</p>
            </TableCell>
            <TableCell>
              <ServerStatus lastCheck={lastCheck} inTable />
            </TableCell>
            <TableCell className="tabular-nums">
              <span className="flex items-center gap-1 whitespace-nowrap">
                {freshness === "unloaded" ? "—" : toolCount}
                {freshness === "stale" && <StaleToolsWarning name={name} inTable />}
              </span>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Authentication({ server }: { server: McpServer }) {
  return (
    <div className="grid min-w-0 gap-1">
      <p>{authLabels[server.auth]}</p>
      {server.headers.length > 0 && (
        <p className="flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-label text-muted-foreground">
          Headers
          {server.headers.map(({ name }) => (
            <code key={name}>{name}</code>
          ))}
        </p>
      )}
    </div>
  );
}

function ConnectedAgents({
  server,
  daemons,
  reload,
}: {
  server: McpServer;
  daemons?: Daemon[];
  reload: () => Promise<void>;
}) {
  const directory = useResource(client.listAgents);
  const { reload: reloadAgents } = directory;
  const previous = useRef(daemons);
  useEffect(() => {
    if (previous.current !== daemons) void reloadAgents();
    previous.current = daemons;
  }, [daemons, reloadAgents]);
  if (directory.failed) {
    return <LoadFailure retry={reloadAgents}>Could not load connected agents.</LoadFailure>;
  }
  if (!directory.data) return <TableSkeleton label="agents" />;
  const { agents } = directory.data;
  const byId = new Map(agents.map((a) => [a.agentId, a]));
  const labels = listLabels(agents.map((a) => [a.agentId, a.name]));
  const hosts = new Map(daemons?.map((d) => [d.daemonId, d]));
  if (server.agents.some(({ agentId }) => !byId.has(agentId))) {
    return (
      <LoadFailure
        retry={() => {
          void reload();
          void reloadAgents();
        }}
      >
        Connections changed. Reload the server and agents.
      </LoadFailure>
    );
  }
  return (
    <Table aria-label="Connected agents">
      <TableHeader className="sr-only">
        <TableRow>
          <TableHead>Agent</TableHead>
          <TableHead>Status</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {server.agents.map(({ agentId }) => {
          const agent = byId.get(agentId)!;
          return (
            <TableRow key={agentId} primaryAction>
              <TableCell className="w-full">
                <a
                  data-row-primary
                  className="inline-flex max-w-full align-middle hover:text-primary"
                  href={integrationsLink(agentId)}
                >
                  <AgentIdentity name={labels.get(agentId)!} />
                </a>
              </TableCell>
              <TableCell className="text-right">
                <AgentStatus status={agentStatus(agent, hosts.get(agent.daemonId))} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
function Details({
  server,
  agentsTab,
  daemons,
  blocked,
  show,
  reload,
}: {
  server: McpServer;
  agentsTab: boolean;
  daemons?: Daemon[];
  blocked: boolean;
  show: (a: ServerAction) => void;
  reload: () => Promise<void>;
}) {
  const { serverId, revision, freshness, lastCheck } = server;
  type Operation = "check" | "refresh";
  const [pending, setPending] = useState<Operation>();
  const [requestError, setRequestError] = useState<{
    message: string;
    operation: Operation;
    revision: string;
  }>();
  async function discover(operation: Operation) {
    setPending(operation);
    setRequestError(undefined);
    try {
      const request = operation === "refresh" ? client.refreshMcpTools : client.checkMcpServer;
      await request(serverId, revision);
    } catch (e) {
      setRequestError({
        operation,
        revision,
        message: e instanceof ManagementError ? e.message : "Could not reach the server.",
      });
    } finally {
      await reload();
      setPending(undefined);
    }
  }
  const failed =
    lastCheck && lastCheck.status !== "ok" ? mcpFailures[lastCheck.status][1] : undefined;
  const disabled = !!pending || blocked;
  const failure = requestError?.revision === revision ? requestError : undefined;
  const retryOperation = failure?.operation ?? lastCheck?.operation ?? "check";
  const error = !pending && (failure || failed) && (
    <LoadFailure
      className="m-0 sm:mx-0"
      retry={disabled ? undefined : () => void discover(retryOperation)}
    >
      {failure?.message ?? failed}
    </LoadFailure>
  );
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="hidden size-9 shrink-0 place-items-center rounded-md border text-muted-foreground @xl:grid">
            <Plug size={18} />
          </span>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <h2 className="text-base font-medium">{server.name}</h2>
            <ServerStatus lastCheck={lastCheck} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={disabled} onClick={() => void discover("check")}>
            <Activity />
            {pending === "check" ? "Checking…" : "Check"}
          </Button>
          <Button
            aria-label="Delete server"
            title="Delete server"
            size="icon"
            variant="outline"
            className="text-muted-foreground hover:text-destructive"
            disabled={disabled}
            onClick={() => show({ kind: "Delete server", server })}
          >
            <Trash2 />
          </Button>
        </div>
      </header>
      {retryOperation === "check" && error}
      <DetailNavigation
        label="Server details"
        links={[
          { label: "Configure", icon: Settings2, href: mcpLink(serverId), current: !agentsTab },
          { label: "Agents", icon: Bot, href: mcpLink(serverId, "agents"), current: agentsTab },
        ]}
      />
      {agentsTab ? (
        server.agents.length ? (
          <ConnectedAgents server={server} daemons={daemons} reload={reload} />
        ) : (
          <EmptyState title="No connected agents" icon={<Bot className="size-6 text-primary" />}>
            <a href={links.agents.href} className="text-primary underline">
              Choose an agent
            </a>{" "}
            to connect to this server.
          </EmptyState>
        )
      ) : (
        <>
          <DetailBasics
            disabled={disabled}
            onEdit={() => show({ kind: "Edit server", server })}
            fields={[
              { label: "Name", icon: Plug, value: server.name },
              { label: "Server URL", icon: Link2, value: server.url },
              {
                label: "Authentication",
                icon: KeyRound,
                value: <Authentication server={server} />,
              },
            ]}
          />
          <section className="min-w-0 rounded-lg border">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-lg border-b bg-muted/50 px-3 py-2.5 @md:px-4">
              <div className="flex items-center gap-1">
                <h2 className="font-semibold">
                  Tools {freshness !== "unloaded" && "(" + server.toolCount + ")"}
                </h2>
                {freshness === "stale" && <StaleToolsWarning name={server.name} />}
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => void discover("refresh")}
              >
                <RefreshCw />
                {pending === "refresh" ? "Refreshing…" : "Refresh tools"}
              </Button>
            </div>
            {retryOperation === "refresh" && error}
            <ToolList server={server} reload={reload} />
          </section>
        </>
      )}
    </>
  );
}

function ToolList({ server, reload }: { server: McpServer; reload: () => Promise<void> }) {
  const { serverId, freshness } = server;
  const tools = useResource(
    useCallback(() => client.getMcpTools(serverId), [serverId, server.catalogRevision]),
  );
  return tools.failed ? (
    <LoadFailure retry={tools.reload}>Could not load tools.</LoadFailure>
  ) : !tools.data ? (
    <p className="p-3" role="status">
      Loading tools…
    </p>
  ) : tools.data.catalogRevision !== server.catalogRevision ? (
    <LoadFailure retry={reload}>The tool list changed.</LoadFailure>
  ) : !tools.data.tools.length ? (
    <p className="p-4 text-muted-foreground">
      {freshness === "unloaded" ? "Refresh to load tools." : "No tools in the saved list."}
    </p>
  ) : (
    <ul className="divide-y">
      {tools.data.tools.map((t) => (
        <li key={t.name} className="p-3 @md:px-4">
          <code className="font-medium">{t.name}</code>
          {t.description && <p className="text-muted-foreground">{t.description}</p>}
        </li>
      ))}
    </ul>
  );
}

export function Mcp({
  id,
  live,
  agentsTab = false,
  daemons,
}: {
  id?: string;
  live?: boolean;
  agentsTab?: boolean;
  daemons?: Daemon[];
}) {
  const source = useResource(
    useCallback(
      async () => (id ? [await client.getMcpServer(id)] : (await client.listMcpServers()).servers),
      [id],
    ),
  );
  const [action, show] = useState<ServerAction>();
  const prior = useRef(live);
  useEffect(() => {
    if (prior.current === false && live) void source.reload();
    prior.current = live;
  }, [live, source.reload]);
  const blocked = live === false || source.loading;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 px-4 py-3 text-sm wrap-anywhere sm:px-5">
      {source.failed ? (
        <LoadFailure retry={source.reload}>Could not load MCP servers.</LoadFailure>
      ) : !source.data ? (
        <TableSkeleton label="MCP servers" />
      ) : id ? (
        <Details
          server={source.data[0]}
          agentsTab={agentsTab}
          daemons={daemons}
          blocked={blocked}
          show={show}
          reload={source.reload}
        />
      ) : (
        <>
          <div className="flex justify-end">
            <Button disabled={blocked} onClick={() => show({ kind: "Add server" })}>
              <Plus />
              Add server
            </Button>
          </div>
          {!source.data.length ? (
            <EmptyState icon={<Plug className="size-7 text-primary" />} title="No MCP servers">
              Add a server to share its tools with agents.
            </EmptyState>
          ) : (
            <ServerList servers={source.data} />
          )}
        </>
      )}
      {action && (
        <ServerDialog
          action={action}
          close={() => show(undefined)}
          reload={source.reload}
          blocked={blocked}
        />
      )}
    </div>
  );
}
