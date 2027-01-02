import { memo, useState } from "react";
import { Button } from "@agent-gateway/ui-kit";
import type { DebugRecord } from "@agent-gateway/protocol";
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronRight, Dot } from "lucide-react";
import type { DebugEvent } from "../debug-contract";
import { visible } from "./turn-details";

export type Evidence = Exclude<DebugEvent, { type: "status" }>;
type Entry = { position: number; event: Evidence; size: number };
export const emptyTimeline = { rows: [] as Entry[], bytes: 0, evicted: false, count: 0 };
export type Timeline = typeof emptyTimeline;
export function appendEvidence(previous: Timeline, event: Evidence) {
  const size = new TextEncoder().encode(JSON.stringify(event)).length;
  const count = previous.count + 1;
  const rows = [...previous.rows, { position: count, event, size }];
  let bytes = previous.bytes + size,
    evicted = previous.evicted;
  while (rows.length > 300 || bytes > 2 * 1024 * 1024) {
    bytes -= rows.shift()!.size;
    evicted = true;
  }
  return { rows, bytes, evicted, count };
}
function time(at: number) {
  return new Date(at).toISOString().slice(11, 23);
}
function identity(r: DebugRecord) {
  return [
    r.processId?.slice(0, 8),
    r.initiator,
    r.rpcId && "#" + visible(r.rpcId),
    r.call && "call " + r.call,
  ]
    .filter(Boolean)
    .join(" · ");
}
function description(r: DebugRecord) {
  const d = r.data;
  const preview = d.delta ?? d.text ?? d.title;
  return [
    d.replay && "Replay",
    d.httpStatus && "HTTP " + d.httpStatus,
    d.status,
    d.outcome,
    d.reason,
    d.finish,
    d.firstContentMs !== undefined && "First content " + Math.round(d.firstContentMs) + " ms",
    d.usage?.total_tokens !== undefined && d.usage.total_tokens + " tokens",
    d.toolCallId,
    d.optionId,
    preview && (preview.length > 100 ? preview.slice(0, 100) + "…" : preview),
  ]
    .filter(Boolean)
    .map((s) => visible(String(s)))
    .join(" · ");
}

const EvidenceRow = memo(function EvidenceRow({
  entry,
  partial,
}: {
  entry: Entry;
  partial: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const e = entry.event;
  if (e.type === "gap")
    return (
      <p className="bg-amber-50 px-3 py-2 text-xs text-amber-900">
        {e.reason === "interrupted"
          ? "Connection interrupted. Missed events won’t be replayed."
          : "Events lost. Capture incomplete."}
      </p>
    );
  const r = e.type === "exchange" ? e.record : undefined;
  const Direction =
    r?.direction === "in" ? ArrowDownLeft : r?.direction === "out" ? ArrowUpRight : Dot;
  const title = r
    ? r.source === "provider"
      ? r.purpose === "compaction"
        ? "Pi compaction"
        : "Pi assistant"
      : (r.source === "acp" ? "ACP " : "Gateway ") + r.operation
    : "Instructions sampled";
  const detail = r
    ? description(r)
    : e.type === "context" && e.sample === "attachment" && e.turnId
      ? "Joined mid-turn"
      : "";
  return (
    <div className="min-w-0 border-b text-xs">
      <Button
        variant="ghost"
        aria-expanded={expanded}
        className="grid h-auto w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 rounded-none px-3 py-2.5 text-left text-xs font-normal wrap-anywhere whitespace-normal"
        onClick={() => setExpanded(!expanded)}
      >
        <Direction
          aria-label={
            r?.direction === "in" ? "Incoming" : r?.direction === "out" ? "Outgoing" : "Local"
          }
          className="text-muted-foreground"
        />
        <span className="grid min-w-0 gap-1">
          <span className="font-medium">
            {title}{" "}
            {r && (
              <span className={r.phase === "error" ? "text-red-700" : "text-muted-foreground"}>
                {r.phase}
              </span>
            )}
          </span>
          {detail && <span>{detail}</span>}
          <span className="font-mono text-[11px] text-muted-foreground">
            #{entry.position} · {time(e.type === "context" ? e.at : e.record.at)} UTC{" "}
            {r?.elapsedMs !== undefined && "· " + Math.round(r.elapsedMs) + " ms"}{" "}
            {r && identity(r)}
          </span>
          {(partial || r?.data.partial || r?.phase === "gap") && (
            <span className="text-amber-800">Partial capture</span>
          )}
          {(e.type === "context" ? e.omitted : e.record.data.omitted) && (
            <span className="text-amber-800">Fields omitted</span>
          )}
        </span>
        {expanded ? <ChevronDown /> : <ChevronRight />}
      </Button>
      {expanded && (
        <pre className="max-h-80 overflow-auto bg-muted/60 p-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {JSON.stringify(e, null, 2).split("\n").map(visible).join("\n")}
        </pre>
      )}
    </div>
  );
});

export function DebugTimeline({ timeline }: { timeline: Timeline }) {
  // Keep arrival order even when a late response follows another turn or a reconnect.
  const groups: { id?: string; entries: Entry[] }[] = [];
  for (const entry of timeline.rows) {
    const id = entry.event.turnId;
    const last = groups.at(-1);
    if (last && last.id === id) last.entries.push(entry);
    else groups.push({ id, entries: [entry] });
  }
  return (
    <div aria-label="Debug timeline" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      {timeline.evicted && <p className="p-3 text-xs text-amber-800">Older events removed</p>}
      {groups.map(({ id, entries }) => {
        const calls = new Set<string>();
        return (
          <section key={entries[0].position}>
            {id && (
              <h4 className="sticky top-0 z-10 border-y bg-muted px-3 py-1.5 font-mono text-xs">
                Turn {id.slice(0, 8)}
              </h4>
            )}
            {entries.map((entry) => {
              const e = entry.event;
              let partial = false;
              if (e.type === "exchange" && e.record.rpcId) {
                const { source, processId, initiator, rpcId, call } = e.record;
                const key = JSON.stringify([source, processId, initiator, rpcId, call]);
                if (e.record.phase === "request") calls.add(key);
                else if (!calls.has(key)) partial = true;
              }
              return <EvidenceRow key={entry.position} entry={entry} partial={partial} />;
            })}
          </section>
        );
      })}
    </div>
  );
}
