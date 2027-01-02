import { runtimeLabel } from "./runtime-label";
import { workspaceDetails } from "./workspace";
import { useCallback, useEffect, useState, useRef } from "react";
import { ArrowLeft, LockKeyhole, Plus } from "lucide-react";
import { client } from "../client";
import { chatLink, useNavigation } from "../navigation";
import { useResource } from "../hooks/use-resource";
import type { Snapshot, Agent, Filters, Summary, Conversation } from "../resources";
import type { Daemon } from "../contract";
import { listLabels } from "./list-labels";
import { runtimeWarning } from "./chat-details";
import { ChatLayout } from "./chat-layout";
import { Transcript } from "./transcript";
import { DebugPanel } from "./debug-panel";
import { ChatMenu } from "./chat-menu";
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldSkeleton,
  SearchInput,
  SegmentedControl,
  Select,
  Skeleton,
} from "@agent-gateway/ui-kit";
import { ChatListSkeleton, HistorySkeleton, LoadFailure } from "./loading";
import { Details, isWritable, Locked, sourceLabel } from "./chat-details";

const emptyList = {
  active: "No current chats",
  "read-only": "No read-only chats",
  archived: "No archived chats",
};

function chatView(chat: Summary) {
  if (chat.archivedAt) return "archived";
  return isWritable(chat) ? "active" : "read-only";
}

function time(value: string) {
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function NewChat({
  agents,
  labels,
  daemons,
  failed,
  refresh,
  close,
  initial,
}: {
  agents?: Agent[];
  labels: Map<string, string>;
  daemons?: Daemon[];
  failed: boolean;
  refresh: () => void;
  close: () => void;
  initial?: string;
}) {
  const [id, setId] = useState(initial ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const choices = agents?.filter((a) => a.available);
  const hosts = new Map(daemons?.map((d) => [d.daemonId, d.name]));
  const agent = choices?.find((a) => a.agentId === id);
  async function start() {
    if (!agent || pending) return;
    setPending(true);
    try {
      const chat = await client.createConversation(agent.agentId);
      close();
      location.hash = chatLink(chat.conversationId, {
        agentId: initial === agent.agentId ? initial : undefined,
      });
    } catch {
      setError(true);
      setPending(false);
    }
    refresh();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!pending && !open) close();
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>New chat</DialogTitle>
          <DialogDescription>
            {agent
              ? runtimeWarning(agent.runtimeId)
              : "Sending messages may incur provider charges."}
          </DialogDescription>
        </DialogHeader>
        {failed ? (
          <LoadFailure retry={refresh}>Could not load agents.</LoadFailure>
        ) : !choices ? (
          <div className="grid gap-2 font-medium">
            Agent
            <FieldSkeleton label="agents" />
          </div>
        ) : !choices.length ? (
          <p>
            No available agents.{" "}
            <a href="#/agents" className="text-primary underline">
              Create or repair an agent
            </a>{" "}
            first.
          </p>
        ) : (
          <>
            <label className="grid grid-cols-1 gap-2 font-medium">
              Agent
              <Select
                label="Agent"
                showTitle={false}
                placeholder="Select an agent"
                disabled={pending}
                value={agent?.agentId}
                options={choices.map((a) => ({
                  value: a.agentId,
                  label: labels.get(a.agentId)!,
                  detail: [
                    hosts.get(a.daemonId),
                    runtimeLabel(a.runtimeId),
                    workspaceDetails(a.workspace),
                  ]
                    .filter(Boolean)
                    .join("\n"),
                }))}
                onChange={setId}
              />
            </label>
            {agent && (
              <div className="grid gap-1 rounded-md border bg-muted/50 p-3 text-xs wrap-anywhere">
                {hosts.has(agent.daemonId) && <span>{hosts.get(agent.daemonId)}</span>}
                <code>{runtimeLabel(agent.runtimeId)}</code>
                <code className="whitespace-pre-line">{workspaceDetails(agent.workspace)}</code>
              </div>
            )}
          </>
        )}
        {error && <Alert>Could not confirm creation. Check Chats before trying again.</Alert>}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>
            Cancel
          </Button>
          <Button disabled={!agent || pending || failed} onClick={start}>
            Start chat
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChatRow({
  chat,
  agentName,
  selected,
  filters,
  changed,
}: {
  chat: Summary;
  agentName: string;
  selected: boolean;
  filters: Filters;
  changed: (id: string) => void;
}) {
  return (
    <li className={`relative rounded-md ${selected ? "bg-secondary" : "hover:bg-muted"}`}>
      <a
        className="grid min-w-0 grid-cols-1 gap-0.5 rounded-md px-2.5 py-2 pr-10"
        aria-current={selected ? "page" : undefined}
        href={chatLink(chat.conversationId, filters)}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium">{chat.title ?? "New chat"}</span>
          <time
            className="shrink-0 text-xs text-muted-foreground"
            dateTime={chat.lastActivityAt}
            title={new Date(chat.lastActivityAt).toLocaleString()}
          >
            {time(chat.lastActivityAt)}
          </time>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="truncate">{agentName}</span>
          <span className="shrink-0">{sourceLabel(chat.source)}</span>
          {!isWritable(chat) && (
            <span className="inline-flex shrink-0 items-center gap-1 text-amber-800">
              <LockKeyhole className="size-3" />
              Read-only
            </span>
          )}
        </div>
        {chat.preview && (
          <p className="truncate text-label text-muted-foreground">
            {chat.preview.replace(/\*\*/g, "")}
          </p>
        )}
      </a>
      <div className="absolute top-1 right-1">
        <ChatMenu chat={chat} changed={changed} />
      </div>
    </li>
  );
}

function Thread({
  chat: initial,
  failed,
  reload,
  changed,
  filters,
  refresh,
  start,
}: {
  chat: Conversation | undefined;
  failed: boolean;
  reload: () => Promise<void>;
  changed: (id: string) => void;
  filters: Filters;
  refresh: () => void;
  start: (agentId: string) => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [debug, setDebug] = useState(false);
  const [view, setView] = useState<"Chat" | "Inspector">("Inspector");
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [disconnected, setDisconnected] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const id = initial?.conversationId;
  useEffect(() => {
    if (!id) return;
    let active = true;
    const stop = client.watchConversation(
      id,
      (data) => {
        if (!active || data.conversationId !== id) return;
        setSnapshot(data);
        setDisconnected(false);
      },
      () => {
        if (active) setDisconnected(true);
      },
    );
    return () => {
      active = false;
      stop();
    };
  }, [id, epoch]);
  const chat = snapshot?.conversation ?? initial;
  const telegram = chat?.source === "telegram";
  const audit = useResource(
    useCallback(
      () => (telegram && id ? client.telegramAudit(id) : Promise.resolve(undefined)),
      [telegram, id],
    ),
  );
  const reloadAudit = audit.reload;
  useEffect(() => {
    if (telegram && snapshot) void reloadAudit();
  }, [telegram, snapshot, reloadAudit]);
  const details = telegram && audit.data?.conversationId === id ? audit.data : undefined;
  return (
    <section
      aria-label="Conversation"
      className="@container/thread flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="flex min-h-14 shrink-0 items-center gap-1 border-b px-3 py-2 sm:gap-2 sm:px-5">
        <Button className="md:hidden" variant="ghost" size="icon" asChild>
          <a aria-label="Back to chats" href={chatLink(undefined, filters)}>
            <ArrowLeft />
          </a>
        </Button>
        {!chat && !failed && (
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-4 w-2/5 max-w-48" />
            <Skeleton className="h-3 w-1/4 max-w-28" />
          </div>
        )}
        {chat && (
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-medium">{chat.title ?? "New chat"}</h2>
            <p className="flex flex-wrap gap-x-2 text-xs wrap-anywhere text-muted-foreground">
              <span>{chat.agentName}</span>
              <span>{sourceLabel(chat.source)}</span>
              {chat.archivedAt && <span>Archived</span>}
            </p>
          </div>
        )}
        {chat && <Details chat={chat} audit={details} />}
        {chat && (
          <ChatMenu
            ref={menuTrigger}
            chat={chat}
            changed={changed}
            debug={{
              open: debug,
              toggle: () => {
                setView("Inspector");
                setDebug(!debug);
              },
            }}
          />
        )}
      </div>
      {failed && !chat ? (
        <LoadFailure className="m-3 sm:mx-3" retry={reload}>
          Could not open this chat.
        </LoadFailure>
      ) : !chat ? (
        <HistorySkeleton />
      ) : (
        <>
          {debug && (
            <SegmentedControl
              className="mx-3 my-2 shrink-0 @3xl/thread:hidden"
              stretch
              label="Conversation view"
              options={["Chat", "Inspector"] as const}
              value={view}
              onChange={setView}
            />
          )}
          <div className="flex min-h-0 min-w-0 flex-1">
            <div
              className={`min-h-0 min-w-0 flex-1 flex-col overflow-y-auto ${debug && view === "Inspector" ? "hidden @3xl/thread:flex" : "flex"}`}
            >
              {telegram && audit.failed && (
                <LoadFailure className="m-3 sm:mx-3" retry={reloadAudit}>
                  Telegram activity unavailable.
                </LoadFailure>
              )}
              <Transcript
                audit={details}
                chat={chat}
                snapshot={snapshot}
                disconnected={disconnected}
                reload={async () => {
                  setEpoch((n) => n + 1);
                  await reload();
                }}
                refresh={refresh}
              />
              {!isWritable(chat) && <Locked chat={chat} start={() => start(chat.agentId)} />}
            </div>
            {debug && (
              <DebugPanel
                chat={chat}
                hidden={view === "Chat"}
                close={() => {
                  setDebug(false);
                  menuTrigger.current?.focus();
                }}
              />
            )}
          </div>
        </>
      )}
    </section>
  );
}

export function Chats({ daemons }: { daemons?: Daemon[] }) {
  const { id, filters } = useNavigation();
  const { archived, agentId, status, q } = filters;
  const view = archived ? "archived" : (status ?? "active");
  const agents = useResource(client.listAgents);
  const list = useResource(useCallback(() => client.listConversations({ archived }), [archived]));
  const thread = useResource(
    useCallback(() => (id ? client.getConversation(id) : Promise.resolve(undefined)), [id]),
  );
  function changed(target: string) {
    void list.reload();
    if (target === id) void thread.reload();
  }
  const [creating, setCreating] = useState(false);
  const [initial, setInitial] = useState<string>();
  function start(agentId?: string) {
    setInitial(agentId);
    setCreating(true);
    void agents.reload();
  }
  const [query, setQuery] = useState(q ?? "");
  useEffect(() => setQuery(q ?? ""), [q]);
  const names = new Map(agents.data?.agents.map((a) => [a.agentId, a.name]));
  const chats = list.data?.conversations;
  for (const chat of chats ?? []) {
    if (!names.has(chat.agentId)) names.set(chat.agentId, chat.agentName);
  }
  if (agentId && !names.has(agentId)) names.set(agentId, "Agent");
  const labels = listLabels(names);
  const matches = chats?.filter(
    (c) =>
      (!agentId || agentId === c.agentId) &&
      chatView(c) === view &&
      (!query || (c.title ?? "New chat").toLowerCase().includes(query.toLowerCase())),
  );
  function change(values: Filters) {
    history.replaceState(null, "", chatLink(id, { ...filters, ...values }));
    window.dispatchEvent(new Event("hashchange"));
  }
  function refresh() {
    void list.reload();
    void agents.reload();
  }
  return (
    <>
      <ChatLayout
        thread={
          id && (
            <Thread
              key={id}
              chat={thread.data?.conversationId === id ? thread.data : undefined}
              failed={thread.failed}
              reload={thread.reload}
              changed={changed}
              filters={filters}
              refresh={refresh}
              start={start}
            />
          )
        }
      >
        <div className="grid shrink-0 gap-2 border-b p-3">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              className="min-w-28 flex-1"
              label="Search chats"
              placeholder="Title"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                change({ q: e.target.value });
              }}
            />
            <Button onClick={() => start(agentId)} className="gap-1 px-2">
              <Plus />
              New chat
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Select
              label="Filter by agent"
              value={agentId ?? "all"}
              options={[
                { value: "all", label: "All agents" },
                ...Array.from(labels, ([value, label]) => ({ value, label })),
              ]}
              onChange={(next) => change({ agentId: next === "all" ? undefined : next })}
            />
            <Select
              label="Filter by status"
              value={view}
              options={[
                { value: "active", label: "Current" },
                { value: "read-only", label: "Read-only" },
                { value: "archived", label: "Archived" },
              ]}
              onChange={(next) =>
                change({
                  archived: next === "archived",
                  status: next === "read-only" ? next : undefined,
                })
              }
            />
          </div>
        </div>
        {list.failed ? (
          <LoadFailure className="m-3 sm:mx-3" retry={agents.failed ? refresh : list.reload}>
            Could not load chats.
          </LoadFailure>
        ) : !matches ? (
          <ChatListSkeleton />
        ) : !matches.length ? (
          <p className="p-4 text-center text-muted-foreground">
            {query || agentId ? "No matching chats" : emptyList[view]}
          </p>
        ) : (
          <ul className="min-h-20 space-y-0.5 overflow-y-auto p-1.5">
            {matches.map((chat) => (
              <ChatRow
                key={chat.conversationId}
                changed={changed}
                chat={chat}
                agentName={labels.get(chat.agentId)!}
                filters={filters}
                selected={id === chat.conversationId}
              />
            ))}
          </ul>
        )}
      </ChatLayout>
      {creating && (
        <NewChat
          labels={labels}
          daemons={daemons}
          agents={agents.data?.agents}
          failed={agents.failed}
          refresh={refresh}
          close={() => setCreating(false)}
          initial={initial}
        />
      )}
    </>
  );
}
