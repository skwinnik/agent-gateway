import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, LockKeyhole, Plus, Search } from "lucide-react";
import { client } from "../client";
import { chatLink, useNavigation } from "../navigation";
import { useResource } from "../hooks/use-resource";
import type { Snapshot, Agent, Filters, Summary, Conversation } from "../resources";
import { ChatLayout } from "./chat-layout";
import { Transcript } from "./transcript";
import { ChatMenu } from "./chat-menu";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select } from "./ui/select";
import { ChatListSkeleton, FieldSkeleton, HistorySkeleton, Skeleton } from "./loading";
import { Details, isWritable, Locked, sourceLabel } from "./chat-details";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";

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
  failed,
  refresh,
  close,
  initial,
}: {
  agents?: Agent[];
  failed: boolean;
  refresh: () => void;
  close: () => void;
  initial?: string;
}) {
  const [id, setId] = useState(initial ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const choices = agents?.filter((a) => a.available);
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
      <DialogContent
        className="max-h-[92svh] grid-cols-1 overflow-y-auto p-6 sm:max-w-md"
        showCloseButton={!pending}
      >
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">New chat</DialogTitle>
          <DialogDescription>
            Creating a chat runs nothing. Sending a message runs the agent on its host and may
            change files or incur provider charges.
          </DialogDescription>
        </DialogHeader>
        {failed ? (
          <p role="alert">
            Could not load agents.{" "}
            <Button variant="link" onClick={refresh}>
              Retry
            </Button>
          </p>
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
                placeholder="Select an agent"
                disabled={pending}
                value={agent?.agentId}
                options={choices.map((a) => ({
                  value: a.agentId,
                  label: a.name,
                  detail: `${a.agentId.slice(0, 8)} · ${a.runtimeId} · ${a.workspace}`,
                }))}
                onChange={setId}
              />
            </label>
            {agent && (
              <div className="grid gap-1 rounded-lg border bg-muted/50 p-3 text-xs wrap-anywhere">
                <b>{agent.name}</b>
                <code>{agent.agentId}</code>
                <span>Daemon · {agent.daemonId}</span>
                <code>
                  {agent.runtimeId} · {agent.workspace}
                </code>
              </div>
            )}
          </>
        )}
        {error && <p role="alert">Could not confirm creation. Check Chats before trying again.</p>}
        <DialogFooter className="-mx-6 -mb-6 px-6">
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
  selected,
  filters,
  changed,
}: {
  chat: Summary;
  selected: boolean;
  filters: Filters;
  changed: (id: string) => void;
}) {
  return (
    <li className={`relative rounded-lg ${selected ? "bg-secondary" : "hover:bg-muted"}`}>
      <a
        className="grid min-w-0 gap-1 rounded-lg p-3 pr-10"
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
          <span className="truncate">{chat.agentName}</span> · {sourceLabel(chat.source)}
          {!isWritable(chat) && (
            <span className="inline-flex shrink-0 items-center gap-1 text-amber-800">
              <LockKeyhole className="size-3" />
              Read-only
            </span>
          )}
        </div>
        {chat.preview && (
          <p className="truncate text-[13px] text-muted-foreground">
            {chat.preview.replace(/\*\*/g, "")}
          </p>
        )}
      </a>
      <div className="absolute top-2 right-1">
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
    <section aria-label="Conversation" className="flex h-full min-w-0 flex-1 flex-col">
      <div className="flex min-h-17 items-center gap-3 border-b px-4 py-3 sm:px-6">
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
            <h2 className="truncate text-base font-semibold">{chat.title ?? "New chat"}</h2>
            <p className="truncate text-xs text-muted-foreground">
              {chat.agentName} · {sourceLabel(chat.source)}
              {chat.archivedAt && " · Archived"}
            </p>
          </div>
        )}
        {chat && <Details chat={chat} audit={details} />}
        {chat && <ChatMenu chat={chat} changed={changed} />}
      </div>
      {failed && !chat ? (
        <p className="p-5" role="alert">
          Could not open this chat.{" "}
          <Button onClick={reload} variant="outline">
            Retry
          </Button>
        </p>
      ) : !chat ? (
        <HistorySkeleton />
      ) : (
        <>
          {telegram && audit.failed && (
            <p role="alert" className="p-3 text-sm">
              Telegram activity unavailable.{" "}
              <Button variant="link" onClick={reloadAudit}>
                Retry
              </Button>
            </p>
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
        </>
      )}
    </section>
  );
}

export function Chats() {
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
  for (const chat of chats ?? []) names.set(chat.agentId, chat.agentName);
  if (agentId && !names.has(agentId)) names.set(agentId, "Agent");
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
        <div className="grid gap-4 border-b p-4">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">Chats</h1>
            <Button
              onClick={() => {
                start(agentId);
              }}
            >
              <Plus />
              New chat
            </Button>
          </div>
          <label className="relative">
            <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <Input
              className="h-9 pl-9"
              type="search"
              aria-label="Search chats"
              placeholder="Search by title"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                change({ q: e.target.value });
              }}
            />
          </label>
          <div className="-mt-2 grid grid-cols-2 gap-2">
            <Select
              label="Filter by agent"
              value={agentId ?? "all"}
              options={[
                { value: "all", label: "All agents" },
                ...Array.from(names, ([value, label]) => ({
                  value,
                  label,
                  detail: value.slice(0, 8),
                })),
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
          <p role="alert" className="p-4">
            Could not load chats.{" "}
            <Button onClick={list.reload} variant="outline">
              Retry
            </Button>
          </p>
        ) : !matches ? (
          <ChatListSkeleton />
        ) : !matches.length ? (
          <p className="p-6 text-center text-muted-foreground">
            {query || agentId ? "No matching chats" : emptyList[view]}
          </p>
        ) : (
          <ul className="min-h-0 space-y-1 overflow-y-auto p-2">
            {matches.map((chat) => (
              <ChatRow
                key={chat.conversationId}
                changed={changed}
                chat={chat}
                filters={filters}
                selected={id === chat.conversationId}
              />
            ))}
          </ul>
        )}
      </ChatLayout>
      {creating && (
        <NewChat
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
