import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import { ArrowUp, Bot, LoaderCircle, Square, Server } from "lucide-react";
import { client, ManagementError } from "../client";
import type { Audit, Conversation, Message, Snapshot, Turn } from "../resources";
import { MessageInput, MessageQueue } from "./chat-composer";
import { Activity, Review, visible } from "./turn-details";
import { isWritable, senderLabels } from "./chat-details";
import { Alert, Button } from "@agent-gateway/ui-kit";

function convertMessage(message: Message) {
  return {
    id: message.messageId,
    role: message.role,
    content: message.text,
    createdAt: new Date(message.createdAt),
    metadata: { custom: { simulated: message.simulated } },
  };
}

const RichText = lazy(() => import("./rich-text"));

function Entry({
  agent,
  turns,
  senders,
  audit,
  telegram,
}: {
  agent: string;
  turns: Turn[];
  senders: Map<string, string>;
  audit?: Audit;
  telegram: boolean;
}) {
  const message = useAuiState((s) => s.message);
  const source = audit?.inputs.find((i) => i.messageId === message.id);
  const delivery = audit?.deliveries.filter(
    (d) => d.requestId === source?.requestId && d.kind === "answer",
  );
  const user = message.role === "user";
  const turn = turns.find((t) => t.messageIds.includes(message.id));
  if (!message.content.length) return null;
  const content = message.content[0];
  return (
    <MessagePrimitive.Root
      className={`flex min-w-0 flex-col gap-1.5 ${user ? "items-end" : "items-start"}`}
    >
      {turn?.freshContext && turn.userMessageId === message.id && user && (
        <div className="mb-4 flex w-full items-center gap-3 self-center text-xs font-medium text-secondary-foreground before:flex-1 before:border-t after:flex-1 after:border-t">
          Fresh context starts here
        </div>
      )}
      <div className="flex max-w-full items-center gap-2 text-xs text-muted-foreground">
        {!user && <Bot className="size-4 shrink-0 text-primary" />}
        <span className="truncate font-medium text-foreground">
          {user
            ? source
              ? senders.get(source.senderId) + " · " + source.disposition
              : telegram
                ? "Telegram user"
                : "You"
            : agent}
        </span>
        {message.metadata.custom.simulated === true && (
          <span className="rounded bg-secondary px-1.5 py-0.5 font-medium text-secondary-foreground">
            Demo
          </span>
        )}
        <time
          className="shrink-0"
          dateTime={message.createdAt.toISOString()}
          title={message.createdAt.toLocaleString()}
        >
          {message.createdAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </time>
      </div>
      <div
        className={
          user ? "max-w-[90%] rounded-2xl rounded-tr-sm bg-secondary px-4 py-2.5" : "max-w-full"
        }
      >
        {content?.type === "text" && (
          <Suspense fallback={content.text}>
            <RichText text={content.text} />
          </Suspense>
        )}
      </div>
      {!!delivery?.length && (
        <p className="text-xs text-muted-foreground">
          Telegram reply · {[...new Set(delivery.map((d) => d.state))].join(", ")}
        </p>
      )}
      {turn && <Activity turn={turn} id={message.id} />}
    </MessagePrimitive.Root>
  );
}

type Props = {
  chat: Conversation;
  audit?: Audit;
  snapshot?: Snapshot;
  disconnected: boolean;
  reload: () => Promise<void>;
  refresh: () => void;
};
export function Transcript({ chat, audit, snapshot, disconnected, reload, refresh }: Props) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState<Turn>();
  const [adding, setAdding] = useState(0);
  const submissions = useRef<Promise<unknown>>(Promise.resolve());
  const sending = useRef(false);
  const active = useRef(true);
  const turns = snapshot?.turns ?? [];
  // The submit response can arrive before the first streamed update for this turn.
  const current =
    turns.find((t) => !t.finishedAt) ??
    (accepted && !turns.some((t) => t.turnId === accepted.turnId) ? accepted : undefined);
  const stopping = current?.state === "cancelling";
  const id = chat.conversationId;
  const { daemonName, runtimeId, workspace } = chat.snapshot;
  const writable = isWritable(chat);
  const senders = senderLabels(audit);
  const telegram = chat.source === "telegram";
  const controls = writable || (telegram && audit?.active && !chat.readOnlyReason);
  const available = !disconnected && snapshot?.availability === "available";
  const queue = snapshot?.queue ?? [];
  const queueMode = !!current || pending || adding > 0 || queue.length > 0;
  const canSend = writable && available && !queueMode;
  const previous = useRef("");
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const latest = turns.at(-1);
  useEffect(() => {
    if (latest && previous.current !== latest.turnId + latest.finishedAt) {
      previous.current = latest.turnId + latest.finishedAt;
      refresh();
    }
  }, [latest, refresh]);
  async function enqueue(text: string) {
    const message = { requestId: crypto.randomUUID(), text };
    setAdding((count) => count + 1);
    setError("");
    // Serialize writes from this composer even when Enter is faster than the network.
    const result = submissions.current.then(() => client.enqueueMessage(id, message));
    submissions.current = result;
    try {
      await result;
      return true;
    } catch {
      if (active.current) {
        const saved = await client.listTurns(id).catch(() => undefined);
        if (
          saved?.queue?.some((q) => q.requestId === message.requestId) ||
          saved?.turns.some((t) => t.requestId === message.requestId)
        )
          return true;
        setError(
          "Could not confirm the queued message. Check the queue and history before retrying.",
        );
        await reload();
      }
      return false;
    } finally {
      if (submissions.current === result) submissions.current = Promise.resolve();
      if (active.current) setAdding((count) => count - 1);
    }
  }
  async function control(action: () => Promise<unknown>) {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setError("");
    try {
      await action();
    } catch {
      if (active.current) {
        setError("Could not confirm this action. Check the latest turn before acting again.");
        await reload();
      }
    } finally {
      sending.current = false;
      if (active.current) setPending(false);
    }
  }
  const runtime = useExternalStoreRuntime({
    messages: chat.messages,
    convertMessage,
    isDisabled: !writable || !available,
    isSendDisabled: !canSend,
    isRunning: !!current,
    async onNew(message) {
      if (!canSend || sending.current || message.content[0]?.type !== "text") return;
      const requestId = crypto.randomUUID();
      sending.current = true;
      setPending(true);
      setError("");
      try {
        const submission = client.submitTurn(id, requestId, message.content[0].text);
        submissions.current = submission;
        const turn = await submission;
        if (active.current && !turn.finishedAt) setAccepted(turn);
      } catch (e) {
        submissions.current = Promise.resolve();
        if (!active.current) return;
        if (e instanceof ManagementError) setError(e.message);
        else {
          const saved = await client.listTurns(id).catch(() => undefined);
          if (!saved?.turns.some((t) => t.requestId === requestId))
            setError(
              "Could not confirm delivery. Check the refreshed history before sending again.",
            );
        }
        if (active.current) await reload();
      } finally {
        sending.current = false;
        if (active.current) {
          setPending(false);
          refresh();
        }
      }
    },
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-muted/60 px-4 py-2 text-xs sm:px-6">
          <Server className="size-3.5 text-muted-foreground" />
          <span className="font-medium wrap-anywhere">{visible(daemonName)}</span>
          <span aria-hidden="true">/</span>
          <code className="wrap-anywhere">{runtimeId}</code>
          <code className="text-muted-foreground wrap-anywhere">{visible(workspace)}</code>
        </div>
        {audit && (
          <div className="flex flex-wrap gap-2 border-b px-4 py-2 text-xs sm:px-6">
            <strong>@{audit.username}</strong> ·{" "}
            {audit.retired ? "Retired" : audit.active ? "Active route" : "Disabled"}
          </div>
        )}
        <ThreadPrimitive.Viewport className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-5 py-6 sm:px-8">
            {!chat.messages.length && (
              <div className="my-auto grid justify-items-center gap-2 text-center">
                <span className="mb-2 grid size-14 place-items-center rounded-2xl bg-secondary text-primary">
                  <Bot className="size-7" />
                </span>
                <h3 className="text-xl font-semibold tracking-tight wrap-anywhere">
                  {chat.agentName}
                </h3>
                <p className="max-w-72 leading-6 text-muted-foreground">
                  {writable
                    ? "Send a message to start a live session in this workspace."
                    : "No messages in this chat."}
                </p>
              </div>
            )}
            <ThreadPrimitive.Messages>
              {() => (
                <Entry
                  senders={senders}
                  agent={chat.agentName}
                  turns={turns}
                  audit={audit}
                  telegram={telegram}
                />
              )}
            </ThreadPrimitive.Messages>
            {current && controls && (
              <>
                {current.permissions.map((p) => (
                  <Review
                    key={p.permissionId}
                    request={p}
                    disabled={pending || !available || current.reconnecting}
                    select={(option) =>
                      void control(() =>
                        client.decidePermission(id, current.turnId, p.permissionId, option),
                      )
                    }
                  />
                ))}
                {current.state === "awaiting_context" && (
                  <section
                    aria-label="Fresh context"
                    className="grid gap-3 rounded-xl border bg-muted p-4"
                  >
                    <h3 className="font-semibold">Start with fresh context?</h3>
                    <p>
                      The previous session is unavailable. The agent will receive only your pending
                      message. Earlier history stays here for you to review.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={!available || pending || current.reconnecting}
                        onClick={() => void control(() => client.continueTurn(id, current.turnId))}
                      >
                        Start fresh and send
                      </Button>
                      <Button
                        variant="outline"
                        disabled={pending}
                        onClick={() => void control(() => client.cancelTurn(id, current.turnId))}
                      >
                        Cancel
                      </Button>
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
        </ThreadPrimitive.Viewport>
        {error && (
          <Alert tone="danger" className="mx-auto max-w-3xl px-5 py-2">
            {error}
          </Alert>
        )}
        {controls && (
          <div className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-8">
            {!available && (
              <p className="mb-2 text-sm text-amber-900" role="status">
                {disconnected
                  ? "Reconnecting to chat updates…"
                  : !snapshot
                    ? "Checking host…"
                    : snapshot.availability === "unsupported_daemon"
                      ? "Upgrade the daemon to run live chats."
                      : "Host offline. Reconnect the daemon to send a message."}
              </p>
            )}
            {queue.length > 0 && (
              <MessageQueue
                items={
                  audit
                    ? queue.map((q) => {
                        const i = audit.inputs.find((i) => i.requestId === q.requestId);
                        return i ? { ...q, text: senders.get(i.senderId) + " · " + q.text } : q;
                      })
                    : queue
                }
                disabled={pending || disconnected}
                available={available}
                resume={
                  current
                    ? undefined
                    : () => void control(() => client.resumeQueue(id, queue[0].requestId))
                }
                remove={(requestId) =>
                  void control(() => client.removeQueuedMessage(id, requestId))
                }
              />
            )}
            {telegram ? (
              current && (
                <Button
                  disabled={pending || stopping}
                  variant="outline"
                  onClick={() => void control(() => client.cancelTurn(id, current.turnId))}
                >
                  <Square />
                  {stopping ? "Stopping…" : "Stop"}
                </Button>
              )
            ) : (
              <ComposerPrimitive.Root className="flex flex-wrap items-end gap-2 rounded-2xl border border-input bg-white p-2 shadow-xs focus-within:ring-2 focus-within:ring-ring/40">
                <MessageInput
                  afterDemo={chat.messages.at(-1)?.simulated === true}
                  enqueue={queueMode ? enqueue : undefined}
                />
                {current ? (
                  <Button
                    type="button"
                    aria-label={stopping ? "Stopping…" : "Stop"}
                    title="Stop the agent. Stopping cannot undo earlier tool effects."
                    size="icon-lg"
                    className="rounded-xl"
                    disabled={pending || stopping}
                    onClick={() => void control(() => client.cancelTurn(id, current.turnId))}
                  >
                    {stopping ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : (
                      <Square className="size-3.5 fill-current" />
                    )}
                  </Button>
                ) : (
                  !queueMode && (
                    <ComposerPrimitive.Send asChild>
                      <Button aria-label="Send message" size="icon-lg" className="rounded-xl">
                        <ArrowUp className="size-5" />
                      </Button>
                    </ComposerPrimitive.Send>
                  )
                )}
              </ComposerPrimitive.Root>
            )}
          </div>
        )}
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}
