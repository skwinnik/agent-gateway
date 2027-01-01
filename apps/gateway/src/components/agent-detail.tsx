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
import { Alert, Button } from "@agent-gateway/ui-kit";
import { client, ManagementError } from "../client";
import { LoadFailure } from "./loading";
import { useResource } from "../hooks/use-resource";
import { useStartChat } from "../hooks/use-start-chat";
import { AgentIntegrations, ConnectionCard } from "./agent-integrations";
import { AgentStatus, agentStatus } from "./agent-status";
import type { Agent } from "../resources";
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
  const a = agent.data;
  const href = agentLink(agentId);
  const [action, show] = useState<"edit" | "delete">();
  const { start, starting, error } = useStartChat(agent.reload);
  const host = daemons?.find((d) => d.daemonId === a?.daemonId);
  const hostName =
    host?.name ?? (a?.unavailableReason === "daemon_deleted" ? "Deleted daemon" : "Unknown daemon");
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
        <LoadFailure retry={agent.reload}>Could not load agent.</LoadFailure>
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
            <div className="flex min-w-0 items-center gap-4">
              <span className="hidden size-14 shrink-0 place-items-center rounded-2xl border border-blue-100 bg-linear-to-b from-white to-blue-50 text-primary shadow-xs sm:grid">
                <Bot size={28} />
              </span>
              <div className="grid min-w-0 gap-1.5 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-3">
                  <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{a.name}</h1>
                  <AgentStatus status={agentStatus(a, host)} />
                </div>
                <dl className="flex flex-wrap gap-x-4 gap-y-1">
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
          {configuration ? (
            <section
              aria-label="Basics"
              className="grid min-w-0 gap-4 rounded-xl border p-5 shadow-xs"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">Basics</h2>
                <Button size="sm" variant="outline" onClick={() => show("edit")}>
                  <Pencil />
                  Edit
                </Button>
              </div>
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  ["Name", a.name],
                  ["Daemon", hostName],
                  ["Runtime", a.runtimeId],
                  ["Workspace", a.workspace],
                ].map(([label, value]) => (
                  <div key={label} className="grid min-w-0 content-start gap-1">
                    <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
                    <dd className="wrap-anywhere">{value}</dd>
                  </div>
                ))}
              </dl>
              {!a.available && (
                <Alert tone="warning">
                  Rebind this agent to start chats or connect an integration.{" "}
                  <Button variant="link" onClick={() => show("edit")}>
                    Repair environment
                  </Button>
                </Alert>
              )}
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
  if (failed) return <LoadFailure retry={reload}>Could not load connections.</LoadFailure>;
  if (!data) return <p role="status">Loading connections…</p>;
  return (
    <AgentIntegrations
      key={botId ?? "list"}
      agent={agent}
      connections={data.connections}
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
      <h1 className="text-2xl font-semibold">Deleted agent</h1>
      <p className="wrap-anywhere">
        {agentId} · Assignments remain reserved. Review the effect on other agents before
        disconnecting.
      </p>
      <ConnectionCard {...data} open={false} reload={reload} />
    </>
  );
}
