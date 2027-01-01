import { Fragment, useCallback, useState } from "react";
import {
  Cable,
  Settings2,
  Bot,
  Folder,
  Server,
  SquareTerminal,
  Trash2,
  Pencil,
  MessageSquarePlus,
  MessagesSquare,
} from "lucide-react";
import { Alert, Badge, Button, Tooltip } from "@agent-gateway/ui-kit";
import { client, ManagementError } from "../client";
import { LoadFailure, TableSkeleton } from "./loading";
import { useResource } from "../hooks/use-resource";
import { useStartChat } from "../hooks/use-start-chat";
import { AgentIntegrations, ConnectionCard } from "./agent-integrations";
import { AgentStatus, agentStatus } from "./agent-status";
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
  const hostName = host?.name ?? (daemonDeleted ? "Deleted daemon" : "Unknown daemon");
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
              <div className="grid min-w-0 gap-0.5 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-base font-medium">{a.name}</h2>
                  <AgentStatus status={agentStatus(a, host)} />
                </div>
                <dl className="flex flex-wrap gap-x-4 gap-y-1 text-label">
                  <div className="flex min-w-0 gap-1.5">
                    <dt className="text-muted-foreground">Daemon</dt>
                    <dd className="font-medium">{hostName}</dd>
                  </div>
                  <div className="flex min-w-0 gap-1.5">
                    <dt className="text-muted-foreground">Runtime</dt>
                    <dd className="font-medium">{a.runtimeId}</dd>
                  </div>
                </dl>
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
                    status: bindingStatuses[host?.state ?? (daemonDeleted ? "deleted" : "unknown")],
                  },
                  {
                    label: "Runtime",
                    icon: SquareTerminal,
                    value: a.runtimeId,
                    status:
                      bindingStatuses[
                        a.available ? "bound" : daemonDeleted ? "unavailable" : "removed"
                      ],
                  },
                  {
                    label: "Workspace",
                    icon: Folder,
                    value: (
                      <code className="text-label">
                        {a.workspace.split(/(?<=\/)/).map((part, index) => (
                          <Fragment key={index}>
                            {part}
                            <wbr />
                          </Fragment>
                        ))}
                      </code>
                    ),
                  },
                ].map(({ label, icon: Icon, value, status }) => (
                  <div
                    key={label}
                    className="grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 py-2.5 @max-md:last:grid-cols-1 @md:grid-cols-[10rem_minmax(0,1fr)] @md:gap-x-6"
                  >
                    <dt className="flex items-center gap-2 text-label text-muted-foreground">
                      <Icon size={15} aria-hidden />
                      {label}
                    </dt>
                    <dd className="flex items-start wrap-anywhere">
                      {status && <BindingStatus label={label} status={status} />}
                      {value}
                    </dd>
                  </div>
                ))}
                {a.modelSelection && (
                  <div className="grid gap-2 py-3 @md:grid-cols-[10rem_1fr]">
                    <dt className="text-muted-foreground">Model, provider and key</dt>
                    <dd>
                      <ModelSummary selection={a.modelSelection} />
                    </dd>
                  </div>
                )}
                <div className="grid min-w-0 gap-2 py-3 @md:grid-cols-[10rem_1fr]">
                  <dt className="text-muted-foreground">Instructions</dt>
                  <dd className="min-w-0 whitespace-pre-wrap wrap-anywhere">
                    {a.instructions ? (
                      <>
                        <span className="mb-1 block font-medium">
                          {a.instructions.mode === "append" ? "Append" : "Replace"}
                        </span>
                        {a.instructions.text}
                      </>
                    ) : (
                      "None"
                    )}
                  </dd>
                </div>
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

const bindingStatuses = {
  online: ["Online", "success"],
  offline: ["Offline", "neutral"],
  pending: ["Pending", "warning"],
  deleted: ["Deleted", "danger"],
  unknown: ["Unknown", "neutral"],
  bound: ["Bound", "success"],
  removed: ["Removed", "danger"],
  unavailable: ["Unavailable", "neutral"],
} as const;

function BindingStatus({
  label,
  status,
}: {
  label: string;
  status: (typeof bindingStatuses)[keyof typeof bindingStatuses];
}) {
  const [text, tone] = status;
  return (
    <span className="-my-0.5 -ml-6 flex shrink-0">
      <Tooltip content={text}>
        <Badge variant="dot" tone={tone} className="size-6 justify-center">
          <span className="sr-only">{label} status</span>
        </Badge>
      </Tooltip>
    </span>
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
        {agentId} · Assignments remain reserved. Review the effect on other agents before
        disconnecting.
      </p>
      <ConnectionCard {...data} open={false} reload={reload} />
    </>
  );
}
