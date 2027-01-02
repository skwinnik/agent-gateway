import { runtimeLabel } from "./runtime-label";
import { workspaceDetails } from "./workspace";
import { piId } from "@agent-gateway/protocol";
import { listLabels } from "./list-labels";
import { useState } from "react";
import { Copy, Info, LockKeyhole } from "lucide-react";
import type { Conversation, Summary, Audit } from "../resources";
import { Button, Sheet, SheetContent, SheetTitle, SheetTrigger } from "@agent-gateway/ui-kit";

export function runtimeWarning(runtimeId: string) {
  const host =
    runtimeId === piId
      ? "Built-in has no native host file tools. Messages may incur provider charges."
      : "The agent can change files on this host and incur provider charges.";
  return host + " Enabled MCP tools can change data in connected services.";
}

const reasons = {
  agent_deleted: "The agent was deleted.",
  environment_changed: "The agent’s environment changed.",
  daemon_deleted: "The original daemon was deleted.",
  runtime_deleted: "The original runtime was removed.",
};
export function sourceLabel(source: string) {
  return source === "web" ? "Web" : source === "telegram" ? "Telegram" : source;
}

export function senderLabels(audit?: Audit) {
  return listLabels(
    audit?.inputs.map(({ sender, senderId }) => [
      senderId,
      sender && sender !== senderId ? sender : "Telegram user",
    ]) ?? [],
  );
}

export function isWritable(chat: Summary) {
  return chat.source === "web" && chat.status === "active" && chat.canSend;
}

function reason(chat: Conversation) {
  if (chat.readOnlyReason)
    return reasons[chat.readOnlyReason] + " This chat is permanently read-only.";
  if (chat.source === "telegram")
    return "Send messages in Telegram. You can review decisions, stop work and manage queues on active routes.";
  if (chat.source !== "web")
    return "You can only review messages from this source in the dashboard.";
  return "This chat is read-only.";
}

export function Locked({ chat, start }: { chat: Conversation; start: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 border-t bg-muted p-3 text-muted-foreground">
      <LockKeyhole className="size-4" />
      <p>{reason(chat)}</p>
      {chat.agentAvailable && chat.source === "web" && (
        <Button variant="outline" onClick={start}>
          New chat
        </Button>
      )}
    </div>
  );
}

export function Details({ chat, audit }: { chat: Conversation; audit?: Audit }) {
  const [copy, setCopy] = useState("Copy ID");
  const env = chat.snapshot;
  const writable = isWritable(chat);
  const senders = senderLabels(audit);
  return (
    <Sheet onOpenChange={() => setCopy("Copy ID")}>
      <SheetTrigger asChild>
        <Button size="icon-sm" variant="ghost" title="Chat details" aria-label="Chat details">
          <Info />
        </Button>
      </SheetTrigger>
      <SheetContent aria-describedby={undefined} className="p-4">
        <SheetTitle>Chat details</SheetTitle>
        <div className="rounded-md border bg-muted/50 p-3">
          <p className="mb-1 text-xs text-muted-foreground">Conversation ID</p>
          <code className="block text-xs break-all select-all">{chat.conversationId}</code>
          <Button
            size="sm"
            className="mt-2"
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(chat.conversationId);
                setCopy("Copied");
              } catch {
                setCopy("Select the ID to copy");
              }
            }}
          >
            <Copy />
            {copy}
          </Button>
        </div>
        <dl className="grid gap-2">
          {[
            ["Agent", chat.agentName + (chat.agentDeleted ? " (deleted)" : "")],
            ["Agent ID", chat.agentId],
            ["Source", sourceLabel(chat.source)],
            ["Access", writable ? "Writable" : "Read-only"],
            ["Archived", chat.archivedAt ? "Yes" : "No"],
            ["Created", new Date(chat.createdAt).toLocaleString()],
            ["Messages", chat.messageCount],
          ].map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="shrink-0 text-muted-foreground">{label}</dt>
              <dd className="text-right wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted-foreground">{runtimeWarning(chat.snapshot.runtimeId)}</p>
        {!writable && <p className="rounded-md bg-amber-50 p-3 text-amber-900">{reason(chat)}</p>}
        {audit && (
          <section className="grid gap-2 border-t pt-3 text-sm wrap-anywhere">
            <h3 className="font-semibold">Telegram activity</h3>
            <dl className="grid gap-1">
              {[
                ["Bot", "@" + audit.username],
                ["Bot ID", audit.botId],
                ["Chat", audit.chatId],
                ["Topic", audit.topicId],
                ["Route", audit.retired ?? (audit.active ? "Active" : "Disabled")],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3">
                  <dt className="shrink-0 text-muted-foreground">{label}</dt>
                  <dd className="text-right">{value}</dd>
                </div>
              ))}
            </dl>
            {audit.inputs.map((i) => (
              <div key={i.requestId} className="rounded-md bg-muted p-3">
                <strong>{senders.get(i.senderId)}</strong>
                <p>{i.disposition}</p>
                <p className="whitespace-pre-wrap">{i.text}</p>
                {audit.deliveries
                  .filter((d) => d.requestId === i.requestId && d.kind !== "clear")
                  .map((d, j) => (
                    <p className="mt-1 flex flex-wrap gap-x-2 text-xs" key={j}>
                      <span>{d.kind}</span>
                      <span>{d.state}</span>
                      {d.diagnostic && <span className="basis-full">{d.diagnostic}</span>}
                    </p>
                  ))}
              </div>
            ))}
            {audit.decisions.map((d) => (
              <div key={d.id} className="grid gap-1 border-t pt-2">
                <p className="flex flex-wrap gap-x-2">
                  <strong>Decision</strong>
                  <span>{d.state}</span>
                </p>
                <p className="flex flex-wrap gap-x-2 text-label text-muted-foreground">
                  <span>{d.source}</span>
                  {d.actor && <span>{senders.get(d.actor)}</span>}
                </p>
                {d.choice && <p>{d.choice}</p>}
              </div>
            ))}
          </section>
        )}
        <h3 className="border-t pt-3 font-semibold">Original environment</h3>
        <dl className="grid gap-2">
          {[
            ["Daemon", env.daemonName],
            ["Daemon ID", env.daemonId],
            ["Runtime", runtimeLabel(env.runtimeId)],
            ["Workspace", workspaceDetails(env.workspace)],
            ["Revision", env.environmentRevision],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="mb-1 text-xs text-muted-foreground">{label}</dt>
              <dd className="font-mono text-label wrap-anywhere whitespace-pre-line">{value}</dd>
            </div>
          ))}
        </dl>
      </SheetContent>
    </Sheet>
  );
}
