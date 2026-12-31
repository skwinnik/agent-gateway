import { useEffect, useRef, useState } from "react";
import { Bot, LoaderCircle, MessageSquarePlus, Plus, Pencil, Trash2 } from "lucide-react";
import { AgentDialog, type AgentAction } from "./agent-dialog";
import { TableSkeleton } from "./loading";
import { client } from "../client";
import { chatLink } from "../navigation";
import type { Daemon } from "../contract";
import { useResource } from "../hooks/use-resource";
import {
  Alert,
  Badge,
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

export function Agents({ daemons }: { daemons: Daemon[] | undefined }) {
  const { data, failed, reload } = useResource(client.listAgents);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [starting, setStarting] = useState<string>();
  const [action, setAction] = useState<AgentAction>();
  const [error, setError] = useState("");
  const previous = useRef(daemons);
  useEffect(() => {
    if (daemons !== previous.current) void reload();
    previous.current = daemons;
  }, [daemons, reload]);
  async function start(agentId: string) {
    if (starting) return;
    setStarting(agentId);
    setError("");
    try {
      const chat = await client.createConversation(agentId);
      location.hash = chatLink(chat.conversationId);
    } catch {
      setError("Could not confirm creation. Check Chats before trying again.");
      void reload();
    } finally {
      setStarting(undefined);
    }
  }
  const matches = data?.agents.filter(
    (a) =>
      (status === "all" || a.available === (status === "available")) &&
      [
        a.name,
        a.agentId,
        a.daemonId,
        a.workspace,
        a.runtimeId,
        daemons?.find((d) => d.daemonId === a.daemonId)?.name,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <div className="mb-7 flex items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight sm:text-[30px]">
            Agents
            {data && (
              <span className="rounded-md bg-muted px-2 py-0.5 text-sm font-medium tracking-normal text-muted-foreground">
                {data.agents.length}
              </span>
            )}
          </h1>
          <p className="mt-1.5 hidden text-sm text-muted-foreground sm:block">
            Manage workspaces and start chats.
          </p>
        </div>
        <Button size="lg" onClick={() => setAction({ kind: "add" })}>
          <Plus /> Add agent
        </Button>
      </div>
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
        <Alert tone="danger" className="mb-4 text-sm">
          {error}
        </Alert>
      )}
      {failed ? (
        <Alert className="flex items-center gap-3 text-sm">
          Could not load agents.{" "}
          <Button variant="outline" onClick={reload}>
            Retry
          </Button>
        </Alert>
      ) : !data ? (
        <TableSkeleton label="agents" />
      ) : !data.agents.length ? (
        <EmptyState
          title="No agents yet"
          icon={
            <span className="mb-3 grid size-14 place-items-center rounded-2xl border border-blue-100 bg-linear-to-b from-white to-blue-50 text-primary shadow-md shadow-blue-100">
              <Bot className="size-7" />
            </span>
          }
        >
          Add an agent with a configured runtime and a workspace on its daemon.
        </EmptyState>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
            <SegmentedControl
              label="Agent status"
              options={["all", "available", "unavailable"]}
              value={status}
              onChange={setStatus}
            />
            <SearchInput
              className="w-full sm:w-60"
              label="Search agents"
              placeholder="Search agents"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="@container overflow-hidden rounded-xl border shadow-xs">
            <Table aria-label="Agents" className="table-fixed @max-4xl:block">
              <TableHeader className="bg-slate-50 @max-4xl:sr-only [&_th]:px-4 [&_th]:text-xs [&_th]:text-muted-foreground">
                <TableRow>
                  <TableHead>Agent</TableHead>
                  <TableHead>Environment</TableHead>
                  <TableHead className="w-32">Status</TableHead>
                  <TableHead className="w-20">Chats</TableHead>
                  <TableHead className="w-32">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="@max-4xl:block">
                {matches?.map((a) => (
                  <TableRow
                    key={a.agentId}
                    className="@max-4xl:grid @max-4xl:grid-cols-2 @max-4xl:gap-y-2 @max-4xl:p-4 [&_td]:wrap-anywhere [&_td]:whitespace-normal @max-4xl:[&_td]:p-0 @4xl:[&_td]:p-4"
                  >
                    <TableCell className="col-span-2">
                      <div className="font-medium">{a.name}</div>
                      <div className="mt-1 font-mono text-xs text-muted-foreground">
                        {a.agentId}
                      </div>
                    </TableCell>
                    <TableCell className="col-span-2">
                      <div title={a.daemonId}>
                        {daemons?.find((d) => d.daemonId === a.daemonId)?.name ?? "Daemon"}{" "}
                        <span className="font-mono text-xs text-muted-foreground">
                          {a.daemonId.slice(0, 8)}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-xs text-muted-foreground">
                        {a.runtimeId} · {a.workspace}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge tone={a.available ? "success" : "warning"}>
                        {a.available ? "Available" : "Unavailable"}
                      </Badge>
                    </TableCell>
                    <TableCell className="@max-4xl:text-right">
                      <a
                        className="font-medium text-primary hover:underline"
                        href={chatLink(undefined, { agentId: a.agentId })}
                      >
                        {a.chatCount}
                        <span className="@4xl:sr-only">
                          {a.chatCount === 1 ? " chat" : " chats"}
                        </span>
                      </a>
                    </TableCell>
                    <TableCell className="col-span-2">
                      <div className="flex items-center gap-1 @4xl:justify-end">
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
          </div>
        </>
      )}
    </>
  );
}
