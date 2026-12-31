import { useCallback, useState } from "react";
import {
  ArrowLeft,
  Cable,
  Settings2,
  Bot,
  Trash2,
  Pencil,
  MessageSquarePlus,
  MessagesSquare,
} from "lucide-react";
import { Alert, Badge, Button } from "@agent-gateway/ui-kit";
import { client, ManagementError } from "../client";
import { useResource } from "../hooks/use-resource";
import { useStartChat } from "../hooks/use-start-chat";
import { AgentIntegrations, ConnectionCard } from "./agent-integrations";
import { isWritable, sourceLabel } from "./chat-details";
import { AgentDialog } from "./agent-dialog";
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
  const connections = useResource(useCallback(() => client.listConnections(agentId), [agentId]));
  const a = agent.data;
  const href = agentLink(agentId);
  const [action, show] = useState<"edit" | "delete">();
  const { start, starting, error } = useStartChat(agent.reload);
  const host = daemons?.find((d) => d.daemonId === a?.daemonId)?.name;
  const count = connections.data?.connections.length;
  return (
    <div className="grid min-w-0 gap-6 text-sm">
      <a
        className="inline-flex w-fit items-center gap-2 text-muted-foreground hover:text-primary"
        href="#/agents"
      >
        <ArrowLeft size={15} />
        Agents
      </a>
      {agent.failed ? (
        <Alert>
          Could not load agent.{" "}
          <Button variant="outline" onClick={agent.reload}>
            Retry
          </Button>
        </Alert>
      ) : a === null ? (
        botId ? (
          <RetainedConnection key={botId} agentId={agentId} botId={botId} />
        ) : (
          <Alert>Agent not found.</Alert>
        )
      ) : !a ? (
        <p role="status">Loading agent…</p>
      ) : (
        <>
          <header className="flex flex-wrap items-center justify-between gap-5">
            <div className="flex min-w-0 items-start gap-4">
              <span className="hidden size-14 shrink-0 place-items-center rounded-2xl border border-blue-100 bg-linear-to-b from-white to-blue-50 text-primary shadow-xs sm:grid">
                <Bot size={28} />
              </span>
              <div className="grid min-w-0 gap-1.5 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{a.name}</h1>
                  <Badge tone={a.available ? "success" : "warning"}>
                    {a.available ? "Available" : "Unavailable"}
                  </Badge>
                </div>
                <code className="text-xs text-muted-foreground">{a.agentId}</code>
                <p className="text-muted-foreground">
                  {host ?? a.daemonId} · {a.runtimeId} ·{" "}
                  {count === undefined
                    ? connections.failed
                      ? "Telegram unavailable"
                      : "Loading integrations…"
                    : count + (count === 1 ? " Telegram bot" : " Telegram bots")}
                </p>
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
          <nav
            aria-label="Agent details"
            className="flex gap-6 border-b font-medium text-muted-foreground"
          >
            {(
              [
                [false, "Integrations", Cable],
                [true, "Configuration", Settings2],
              ] as const
            ).map(([config, label, Icon]) => (
              <a
                key={label}
                href={href + (config ? "?tab=config" : "")}
                aria-current={configuration === config ? "page" : undefined}
                className="-mb-px flex items-center gap-2 border-b-2 border-transparent py-3 hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-primary"
              >
                <Icon size={16} />
                {label}
              </a>
            ))}
          </nav>
          {configuration && (
            <div className="grid items-start gap-5 lg:grid-cols-2">
              {(
                [
                  [
                    "Basics",
                    [
                      ["Name", a.name],
                      ["Agent ID", agentId],
                    ],
                  ],
                  [
                    "Environment",
                    [
                      ["Daemon", host ? host + " · " + a.daemonId : a.daemonId],
                      ["Runtime", a.runtimeId],
                      ["Workspace", a.workspace],
                    ],
                  ],
                ] as const
              ).map(([title, fields]) => (
                <section className="grid min-w-0 gap-4 rounded-xl border p-5 shadow-xs" key={title}>
                  <div className="flex h-8 items-center justify-between">
                    <h2 className="text-lg font-semibold">{title}</h2>
                    {title === "Basics" && (
                      <Button size="sm" variant="outline" onClick={() => show("edit")}>
                        <Pencil />
                        Edit
                      </Button>
                    )}
                  </div>
                  <dl className="grid gap-4">
                    {fields.map(([label, value]) => (
                      <div key={label} className="grid gap-1">
                        <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                        <dd className="wrap-anywhere">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  {title === "Environment" && !a.available && (
                    <Alert tone="warning">
                      Rebind this agent to start chats or connect a bot.{" "}
                      <Button variant="link" onClick={() => show("edit")}>
                        Repair environment
                      </Button>
                    </Alert>
                  )}
                </section>
              ))}
            </div>
          )}
          {!configuration && (
            <div className="grid min-w-0 grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
              {connections.failed ? (
                <Alert>
                  Could not load connections.{" "}
                  <Button variant="link" onClick={connections.reload}>
                    Retry
                  </Button>
                </Alert>
              ) : connections.data ? (
                <AgentIntegrations
                  key={botId ?? "list"}
                  agent={a}
                  connections={connections.data.connections}
                  selected={botId}
                  refresh={connections.reload}
                />
              ) : (
                <p role="status">Loading connections…</p>
              )}
              <RecentChats agentId={agentId} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function RecentChats({ agentId }: { agentId: string }) {
  const { data, failed, reload } = useResource(
    useCallback(() => client.listConversations({ agentId }), [agentId]),
  );
  const recent = data?.conversations
    .filter((c) => c.agentId === agentId)
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
    .slice(0, 5);
  return (
    <section aria-label="Recent chats" className="grid min-w-0 gap-4">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Recent chats</h2>
        <a
          className="text-sm font-medium text-primary hover:underline"
          href={chatLink(undefined, { agentId })}
        >
          View all chats
        </a>
      </div>
      <div className="divide-y rounded-xl border shadow-xs">
        {failed ? (
          <Alert>
            Could not load chats.{" "}
            <Button variant="link" onClick={reload}>
              Retry
            </Button>
          </Alert>
        ) : !recent ? (
          <p role="status" className="p-4">
            Loading chats…
          </p>
        ) : !recent.length ? (
          <p className="p-5 text-muted-foreground">No recent chats for this agent.</p>
        ) : (
          recent.map((c) => (
            <a
              key={c.conversationId}
              className="grid min-w-0 gap-1.5 p-4 first:rounded-t-xl last:rounded-b-xl hover:bg-muted/60"
              href={chatLink(c.conversationId, {
                agentId,
                status: isWritable(c) ? undefined : "read-only",
              })}
            >
              <span className="truncate font-medium">{c.title || "New chat"}</span>
              <span className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
                <span>
                  {sourceLabel(c.source)}
                  {!isWritable(c) && " · Read-only"}
                </span>
                <time dateTime={c.lastActivityAt}>
                  {new Date(c.lastActivityAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </time>
              </span>
            </a>
          ))
        )}
      </div>
    </section>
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
    return (
      <Alert>
        Could not load the retained connection.{" "}
        <Button variant="link" onClick={reload}>
          Retry
        </Button>
      </Alert>
    );
  if (!data) return <p role="status">Checking connection…</p>;
  return (
    <>
      <h1 className="text-2xl font-semibold">Deleted agent</h1>
      <p className="wrap-anywhere">
        {agentId} · Assignments remain reserved. Review the effect on other agents before
        disconnecting.
      </p>
      <ConnectionCard {...data} open={false} reload={reload} />
    </>
  );
}
