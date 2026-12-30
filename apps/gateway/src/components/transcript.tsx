import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import { ArrowUp, Bot, FlaskConical } from "lucide-react";
import { client, ManagementError } from "../client";
import type { Conversation, Message } from "../resources";
import { isWritable } from "./chat-details";
import { Button } from "./ui/button";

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

function Entry({ agent, progress }: { agent: string; progress?: { id: string; length: number } }) {
  const message = useAuiState((s) => s.message);
  const user = message.role === "user";
  const length = progress?.id === message.id ? progress.length : undefined;
  const content = message.content[0];
  return (
    <MessagePrimitive.Root
      className={`flex min-w-0 flex-col gap-1.5 ${user ? "items-end" : "items-start"}`}
    >
      <div className="flex max-w-full items-center gap-2 text-xs text-muted-foreground">
        {!user && <Bot className="size-4 shrink-0 text-primary" />}
        <span className="truncate font-medium text-foreground">{user ? "You" : agent}</span>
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
          <Suspense fallback={content.text.slice(0, length)}>
            <RichText text={content.text.slice(0, length)} />
          </Suspense>
        )}
      </div>
    </MessagePrimitive.Root>
  );
}

type Props = { chat: Conversation; reload: () => Promise<void>; refresh: () => void };
export function Transcript({ chat, reload, refresh }: Props) {
  const [progress, setProgress] = useState<{ id: string; length: number }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const sending = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    if (!progress) return;
    const message = chat.messages.find((m) => m.messageId === progress.id);
    if (!message) return;
    const timer = setTimeout(
      () =>
        setProgress(
          progress.length >= message.text.length
            ? undefined
            : { ...progress, length: progress.length + 4 },
        ),
      28,
    );
    return () => clearTimeout(timer);
  }, [progress, chat.messages]);
  const canSend = isWritable(chat) && !blocked;
  const runtime = useExternalStoreRuntime({
    messages: chat.messages,
    convertMessage,
    isDisabled: !canSend || pending,
    async onNew(message) {
      if (!canSend || sending.current || message.content[0]?.type !== "text") return;
      sending.current = true;
      setPending(true);
      setError("");
      try {
        const { messages } = await client.sendMessage(chat.conversationId, message.content[0].text);
        if (active.current) setProgress({ id: messages[1].messageId, length: 4 });
      } catch (e) {
        if (
          e instanceof ManagementError &&
          ["conversation_read_only", "source_read_only"].includes(e.code)
        ) {
          setBlocked(true);
        } else
          setError("Could not confirm delivery. Check the refreshed history before sending again.");
      } finally {
        refresh();
        if (active.current) await reload();
        sending.current = false;
        setPending(false);
      }
    },
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="flex min-h-0 flex-1 flex-col">
        <ThreadPrimitive.Viewport className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex min-h-full max-w-3xl flex-col gap-7 px-5 py-6 sm:px-8">
            {!chat.messages.length && (
              <div className="my-auto grid justify-items-center gap-2 text-center">
                <span className="mb-2 grid size-14 place-items-center rounded-2xl bg-secondary text-primary">
                  <Bot className="size-7" />
                </span>
                <h3 className="text-xl font-semibold tracking-tight wrap-anywhere">
                  {chat.agentName}
                </h3>
                <p className="max-w-72 leading-6 text-muted-foreground">
                  {canSend
                    ? "Send a message to test this agent. Demo replies run entirely in the gateway."
                    : "No messages in this chat."}
                </p>
              </div>
            )}
            <ThreadPrimitive.Messages>
              {() => <Entry agent={chat.agentName} progress={progress} />}
            </ThreadPrimitive.Messages>
          </div>
        </ThreadPrimitive.Viewport>
        {error && (
          <p role="alert" className="mx-auto max-w-3xl px-5 py-2 text-destructive">
            {error}
          </p>
        )}
        {canSend && (
          <div className="mx-auto w-full max-w-3xl px-4 pb-4 sm:px-8">
            <ComposerPrimitive.Root className="flex items-end gap-3 rounded-2xl border border-input bg-white p-2 shadow-xs focus-within:ring-2 focus-within:ring-ring/40">
              <ComposerPrimitive.Input
                aria-label="Message"
                placeholder="Write a message…"
                submitMode="enter"
                maxLength={16384}
                rows={1}
                className="max-h-40 min-h-9 min-w-0 flex-1 resize-none px-2 py-2 text-base outline-none sm:text-sm"
              />
              <ComposerPrimitive.Send asChild>
                <Button aria-label="Send message" size="icon-lg" className="rounded-xl">
                  <ArrowUp className="size-5" />
                </Button>
              </ComposerPrimitive.Send>
            </ComposerPrimitive.Root>
            <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
              <FlaskConical className="size-3.5" />
              Demo · Replies are simulated
            </p>
          </div>
        )}
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}
