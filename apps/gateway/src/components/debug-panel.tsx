import { useEffect, useState } from "react";
import { DebugInstructions } from "./debug-instructions";
import { Button, SegmentedControl } from "@agent-gateway/ui-kit";
import { appendEvidence, emptyTimeline, DebugTimeline } from "./debug-timeline";
import { X, Activity } from "lucide-react";
import { client } from "../client";
import type { Conversation } from "../resources";
import type { DebugReason } from "../debug-contract";

const reasons: Record<DebugReason, string> = {
  binding_closed: "This chat’s environment is closed. Open a current chat.",
  unsupported_daemon: "Update the gateway and daemon to use Debug.",
  daemon_unavailable: "Daemon offline. Reconnect the host and retry.",
  busy: "Too many viewers. Close another inspector and retry.",
};
export function DebugPanel({
  chat,
  hidden,
  close,
}: {
  chat: Conversation;
  hidden: boolean;
  close: () => void;
}) {
  const [status, setStatus] = useState<"Connecting" | "Reconnecting" | "Live" | "Unavailable">(
    "Connecting",
  );
  const [reason, setReason] = useState<DebugReason>();
  const [tab, setTab] = useState<"Timeline" | "Instructions">("Timeline");
  const [timeline, setTimeline] = useState(emptyTimeline);
  const [attempt, setAttempt] = useState(0);
  const id = chat.conversationId;
  useEffect(() => {
    let active = true;
    const detach = client.watchDebug(
      id,
      (event) => {
        if (!active || id !== event.conversationId) return;
        if (event.type !== "status") setTimeline((t) => appendEvidence(t, event));
        else {
          setReason(event.reason);
          setStatus(
            event.status === "live"
              ? "Live"
              : event.status === "unavailable"
                ? "Unavailable"
                : "Connecting",
          );
        }
      },
      () => {
        if (active) {
          setStatus("Reconnecting");
          setTimeline((t) =>
            appendEvidence(t, {
              type: "gap",
              reason: "interrupted",
              conversationId: id,
              sequence: 0,
            }),
          );
        }
      },
    );
    return () => {
      active = false;
      detach();
    };
  }, [id, attempt]);
  return (
    <aside
      id="runtime-debug"
      aria-label="Runtime debug"
      className={`min-h-0 min-w-0 flex-1 flex-col border-t bg-background @3xl/thread:flex @3xl/thread:max-w-[47%] @3xl/thread:border-t-0 @3xl/thread:border-l ${hidden ? "hidden" : "flex"}`}
    >
      <div className="flex shrink-0 items-center gap-2 px-3 pt-2">
        <span role="status" className="flex items-center gap-1.5 text-xs font-medium">
          <Activity
            className={
              status === "Live" ? "size-4 text-emerald-600" : "size-4 text-muted-foreground"
            }
          />
          {status}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {chat.title ?? "New chat"}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setTimeline(emptyTimeline)}
          disabled={!timeline.rows.length}
        >
          Clear
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close Debug" onClick={close}>
          <X />
        </Button>
      </div>
      <p className="px-3 pb-2 text-xs text-muted-foreground">
        Messages and instructions may contain sensitive data.
      </p>
      {reason && (
        <div className="grid justify-items-start gap-2 border-t p-3">
          <p>{reasons[reason]}</p>
          {reason !== "binding_closed" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setStatus("Reconnecting");
                setReason(undefined);
                setAttempt((n) => n + 1);
              }}
            >
              Retry Debug
            </Button>
          )}
        </div>
      )}
      <SegmentedControl
        variant="underline"
        className="shrink-0 border-b px-2"
        label="Debug view"
        options={["Timeline", "Instructions"] as const}
        value={tab}
        onChange={setTab}
      />
      {tab === "Timeline" && chat.snapshot.runtimeId !== "builtin:pi" && (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          Provider traffic unavailable for external programs.
        </p>
      )}
      {tab === "Timeline" &&
        status === "Live" &&
        !timeline.rows.some((row) => row.event.type === "exchange") && (
          <p className="border-t p-3 text-xs text-muted-foreground">Waiting for activity</p>
        )}
      {tab === "Timeline" ? (
        <DebugTimeline timeline={timeline} />
      ) : (
        <DebugInstructions timeline={timeline} />
      )}
    </aside>
  );
}
