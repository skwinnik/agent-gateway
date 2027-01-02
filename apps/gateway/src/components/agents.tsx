import { runtimeLabel } from "./runtime-label";
import { workspaceLabel } from "./workspace";
import { useEffect, useRef, useState } from "react";
import { Bot, LoaderCircle, MessageSquarePlus, Plus, Pencil, Trash2 } from "lucide-react";
import { useStartChat } from "../hooks/use-start-chat";
import { listLabels } from "./list-labels";
import { AgentIdentity } from "./agent-identity";
import { AgentStatus, agentStatus } from "./agent-status";
import { AgentDialog, type AgentAction } from "./agent-dialog";
import { LoadFailure, TableSkeleton } from "./loading";
import { client } from "../client";
import { agentLink, chatLink } from "../navigation";
import type { Daemon } from "../contract";
import { useResource } from "../hooks/use-resource";
import {
  Alert,
  Button,
  EmptyState,
  SearchInput,
  SegmentedControl,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@agent-gateway/ui-kit";

export function Agents({
  daemons,
  onCount,
}: {
  daemons: Daemon[] | undefined;
  onCount?: (count?: number) => void;
}) {
  const { data, failed, reload } = useResource(client.listAgents);
  useEffect(() => {
    onCount?.(data?.agents.length);
    return () => onCount?.(undefined);
  }, [data?.agents.length, onCount]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("All");
  const { start, starting, error } = useStartChat(reload);
  const [action, setAction] = useState<AgentAction>();
  const previous = useRef(daemons);
  useEffect(() => {
    if (daemons !== previous.current) void reload();
    previous.current = daemons;
  }, [daemons, reload]);
  const hosts = new Map(daemons?.map((d) => [d.daemonId, d]));
  const labels = listLabels(data?.agents.map((a) => [a.agentId, a.name]) ?? []);
  const search = query.trim().toLowerCase();
  const matches = data?.agents
    .map((agent) => {
      const host = hosts.get(agent.daemonId);
      return { agent, host, readiness: agentStatus(agent, host) };
    })
    .filter(
      ({ agent: a, host, readiness }) =>
        (status === "All" || status === readiness.label) &&
        [
          labels.get(a.agentId),
          a.agentId,
          a.daemonId,
          workspaceLabel(a.workspace),
          runtimeLabel(a.runtimeId),
          a.runtimeId,
          host?.name,
        ]
          .join(" ")
          .toLowerCase()
          .includes(search),
    );
  return (
    <>
      {action && (
        <AgentDialog
          action={
            action.kind === "add"
              ? action
              : {
                  ...action,
                  agent:
                    data?.agents.find((a) => a.agentId === action.agent.agentId) ?? action.agent,
                }
          }
          daemons={daemons}
          refresh={reload}
          close={() => setAction(undefined)}
        />
      )}
      {error && (
        <Alert tone="danger" className="mx-4 my-2 text-sm">
          {error}
        </Alert>
      )}
      {(data || failed) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2 sm:px-5">
          {!!data?.agents.length && (
            <SegmentedControl
              variant="underline"
              label="Agent status"
              options={["All", "Ready", "Not ready", "Error"]}
              value={status}
              onChange={setStatus}
            />
          )}
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2 @max-2xl:basis-full">
            {!!data?.agents.length && (
              <SearchInput
                className="min-w-36 flex-1 @2xl:max-w-56"
                label="Search agents"
                placeholder="Search agents"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            <Button onClick={() => setAction({ kind: "add" })}>
              <Plus /> Add agent
            </Button>
          </div>
        </div>
      )}
      {failed ? (
        <LoadFailure retry={reload}>Could not load agents.</LoadFailure>
      ) : !data ? (
        <TableSkeleton label="agents" />
      ) : !data.agents.length ? (
        <EmptyState title="No agents yet" icon={<Bot className="size-6 text-primary" />}>
          Add an agent to start a chat.
        </EmptyState>
      ) : (
        <Table aria-label="Agents" className="table-fixed @max-3xl:block">
          <TableHeader className="@max-3xl:sr-only">
            <TableRow>
              <TableHead>Agent</TableHead>
              <TableHead>Environment</TableHead>
              <TableHead className="w-36">Status</TableHead>
              <TableHead className="w-20">Chats</TableHead>
              <TableHead className="w-36">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="@max-3xl:block">
            {matches?.map(({ agent: a, host, readiness }) => (
              <TableRow
                key={a.agentId}
                primaryAction
                className="@max-3xl:grid @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:items-center @max-3xl:gap-x-2 @max-3xl:gap-y-1 @max-3xl:px-4 @max-3xl:py-2"
              >
                <TableCell className="@max-3xl:h-auto @max-3xl:p-0">
                  <a
                    data-row-primary
                    href={agentLink(a.agentId)}
                    className="inline-flex max-w-full rounded-sm hover:text-primary hover:underline"
                  >
                    <AgentIdentity name={labels.get(a.agentId) ?? a.name} />
                  </a>
                </TableCell>
                <TableCell className="col-span-2 @max-3xl:h-auto @max-3xl:p-0 @max-3xl:text-label">
                  <div>{host?.name ?? "Daemon"}</div>
                  <div className="font-mono text-xs text-muted-foreground">
                    {runtimeLabel(a.runtimeId)}
                  </div>
                </TableCell>
                <TableCell className="@max-3xl:col-start-2 @max-3xl:row-start-1 @max-3xl:h-auto @max-3xl:p-0 @max-3xl:text-right">
                  <AgentStatus status={readiness} inTable />
                </TableCell>
                <TableCell className="@max-3xl:h-auto @max-3xl:p-0">
                  <a
                    className="font-medium text-primary hover:underline"
                    href={chatLink(undefined, { agentId: a.agentId })}
                  >
                    {a.chatCount}
                    <span className="@3xl:sr-only">{a.chatCount === 1 ? " chat" : " chats"}</span>
                  </a>
                </TableCell>
                <TableCell className="@max-3xl:h-auto @max-3xl:p-0">
                  <div className="flex items-center justify-end gap-1">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="New chat"
                      title="New chat"
                      aria-busy={starting === a.agentId}
                      disabled={!a.available || !!starting}
                      onClick={() => start(a.agentId)}
                    >
                      {starting === a.agentId ? (
                        <LoaderCircle className="animate-spin" />
                      ) : (
                        <MessageSquarePlus />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Edit agent"
                      title="Edit agent"
                      onClick={() => setAction({ kind: "edit", agent: a })}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-destructive"
                      aria-label="Delete agent"
                      title="Delete agent"
                      onClick={() => setAction({ kind: "delete", agent: a })}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {!matches?.length && (
              <TableRow>
                <TableCell colSpan={5} className="h-36 text-center text-muted-foreground">
                  No matching agents
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      )}
    </>
  );
}
