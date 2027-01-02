import { runtimeLabel } from "./runtime-label";
import { workspaceLabel } from "./workspace";
import { useCallback, useState } from "react";
import {
  Cable,
  Settings2,
  Bot,
  Box,
  FileText,
  Folder,
  Server,
  SquareTerminal,
  Trash2,
  TriangleAlert,
  Pencil,
  MessageSquarePlus,
  MessagesSquare,
} from "lucide-react";
import { Alert, Button, Tooltip } from "@agent-gateway/ui-kit";
import { client, ManagementError } from "../client";
import { LoadFailure, TableSkeleton } from "./loading";
import { useResource } from "../hooks/use-resource";
import { useStartChat } from "../hooks/use-start-chat";
import { AgentIntegrations, ConnectionCard } from "./agent-integrations";
import { AgentStatus, agentStatus, daemonWarning } from "./agent-status";
import type { Agent } from "../resources";
import { ModelSummary } from "./model-fields";
import { AgentDialog } from "./agent-dialog";
import { DetailNavigation } from "./detail-navigation";
import { agentLink, chatLink } from "../navigation";
import type { Daemon } from "../contract";

type Props = { agentId: string; botId?: string; configuration: boolean; daemons?: Daemon[] };
export function AgentDetail({ agentId, botId, configuration, daemons }: Props) {
  const agent = useResource(
    useCallback(async () => {
      try {
        return await client.getAgent(agentId);
      } catch (e) {
        if (e instanceof ManagementError && e.code === "agent_not_found") return null;
        throw e;
      }
    }, [agentId]),
  );
  const a = agent.data;
  const href = agentLink(agentId);
  const [action, show] = useState<"edit" | "delete">();
  const { start, starting, error } = useStartChat(agent.reload);
  const daemonDeleted = a?.unavailableReason === "daemon_deleted";
  const host = daemonDeleted ? undefined : daemons?.find((d) => d.daemonId === a?.daemonId);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3 px-4 py-3 text-sm sm:px-5">
      {agent.failed ? (
        <LoadFailure retry={agent.reload}>Could not load agent.</LoadFailure>
      ) : a === null ? (
        botId ? (
          <RetainedConnection key={botId} agentId={agentId} botId={botId} />
        ) : (
          <Alert>Agent not found.</Alert>
        )
      ) : !a ? (
        <TableSkeleton label="agent" />
      ) : (
        <>
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="hidden size-9 shrink-0 place-items-center rounded-md border text-muted-foreground @xl:grid">
                <Bot size={18} />
              </span>
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 wrap-anywhere">
                <h2 className="text-base font-medium">{a.name}</h2>
                <AgentStatus status={agentStatus(a, host)} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                className="mr-2 inline-flex items-center gap-2 font-medium hover:text-primary"
                href={chatLink(undefined, { agentId })}
              >
                <MessagesSquare size={16} />
                {a.chatCount} {a.chatCount === 1 ? "chat" : "chats"}
              </a>
              <Button disabled={!a.available || !!starting} onClick={() => start(agentId)}>
                <MessageSquarePlus />
                New chat
              </Button>
              <Button
                aria-label="Delete agent"
                title="Delete agent"
                size="icon"
                variant="outline"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => show("delete")}
              >
                <Trash2 />
              </Button>
            </div>
          </header>
          {error && <Alert tone="danger">{error}</Alert>}
          {action && (
            <AgentDialog
              action={{ kind: action, agent: a }}
              daemons={daemons}
              refresh={agent.reload}
              close={() => show(undefined)}
              onDeleted={() => {
                location.hash = "#/agents";
              }}
            />
          )}
          <DetailNavigation
            label="Agent details"
            links={[
              { label: "Integrations", icon: Cable, href, current: !configuration },
              {
                label: "Configuration",
                icon: Settings2,
                href: href + "?tab=config",
                current: configuration,
              },
            ]}
          />
          {configuration ? (
            <section aria-label="Basics" className="min-w-0 rounded-lg border">
              <div className="flex items-center justify-between rounded-t-lg border-b bg-muted/50 px-3 py-2.5 @md:px-4">
                <h2 className="font-semibold">Basics</h2>
                <Button size="sm" variant="outline" onClick={() => show("edit")}>
                  <Pencil />
                  Edit
                </Button>
              </div>
              <dl className="divide-y px-3 @md:px-4">
                {[
                  { label: "Name", icon: Bot, value: a.name },
                  {
                    label: "Daemon",
                    icon: Server,
                    value: host?.name ?? "—",
                    warning: daemonDeleted ? "The daemon was deleted." : daemonWarning(host),
                  },
                  {
                    label: "Runtime",
                    icon: SquareTerminal,
                    value: runtimeLabel(a.runtimeId),
                    warning: a.available
                      ? undefined
                      : daemonDeleted
                        ? "The runtime is unavailable because its daemon was deleted."
                        : "The runtime was removed. Choose Edit and then Rebind to select another runtime.",
                  },
                  {
                    label: "Workspace",
                    icon: Folder,
                    value: workspaceLabel(a.workspace),
                  },
                  ...(a.modelSelection
                    ? [
                        {
                          label: "Model",
                          icon: Box,
                          value: <ModelSummary selection={a.modelSelection} />,
                        },
                      ]
                    : []),
                  {
                    label: "Instructions",
                    icon: FileText,
                    value: a.instructions ? (
                      <div className="min-w-0 whitespace-pre-wrap">
                        <span className="mb-1 block font-medium">
                          {a.instructions.mode === "append" ? "Append" : "Replace"}
                        </span>
                        {a.instructions.text}
                      </div>
                    ) : (
                      "None"
                    ),
                  },
                ].map(({ label, icon: Icon, value, warning }) => (
                  <div
                    key={label}
                    className="grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 py-2.5 @max-md:last:grid-cols-1 @md:grid-cols-[10rem_minmax(0,1fr)] @md:gap-x-6"
                  >
                    <dt className="flex items-center gap-2 text-label text-muted-foreground">
                      <Icon size={15} aria-hidden />
                      {label}
                    </dt>
                    <dd className="flex min-w-0 items-start gap-1 wrap-anywhere">
                      {value}
                      {warning && (
                        <Tooltip content={warning}>
                          <span className="-my-0.5 grid size-6 place-items-center text-amber-700">
                            <TriangleAlert size={16} aria-hidden />
                            <span className="sr-only">{label} warning</span>
                          </span>
                        </Tooltip>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : (
            <AgentConnections agent={a} botId={botId} />
          )}
        </>
      )}
    </div>
  );
}

function AgentConnections({ agent, botId }: { agent: Agent; botId?: string }) {
  const { agentId } = agent;
  const { data, failed, reload } = useResource(
    useCallback(() => client.listConnections(agentId), [agentId]),
  );
  return (
    <AgentIntegrations
      key={botId ?? "list"}
      agent={agent}
      connections={data?.connections}
      failed={failed}
      selected={botId}
      refresh={reload}
    />
  );
}

function RetainedConnection({ agentId, botId }: { agentId: string; botId: string }) {
  const { data, failed, reload } = useResource(
    useCallback(async () => {
      const [connection, bot] = await Promise.all([
        client.getConnection(agentId, botId),
        client.getBot(botId),
      ]);
      if (
        connection.agentId !== agentId ||
        connection.botId !== botId ||
        bot.botId !== botId ||
        bot.revision !== connection.revision
      )
        throw Error();
      return { connection, bot };
    }, [agentId, botId]),
  );
  if (failed)
    return <LoadFailure retry={reload}>Could not load the retained connection.</LoadFailure>;
  if (!data) return <p role="status">Checking connection…</p>;
  return (
    <>
      <h2 className="text-base font-medium">Deleted agent</h2>
      <p className="wrap-anywhere">
        <code className="block text-xs text-muted-foreground">{agentId}</code>
        Assignments remain reserved. Review the effect on other agents before disconnecting.
      </p>
      <ConnectionCard {...data} open={false} reload={reload} />
    </>
  );
}
