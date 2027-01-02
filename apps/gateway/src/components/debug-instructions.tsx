import type { DebugRecord } from "@agent-gateway/protocol";
import type { Evidence, Timeline } from "./debug-timeline";
import { visible } from "./turn-details";

type Sample = Extract<Evidence, { type: "context" }>;
function exposed(text?: string): text is string {
  return text !== undefined && text !== "[omitted]";
}
function Difference({ text, base }: { text: string; base?: string }) {
  let left = 0,
    right = 0;
  if (base !== undefined) {
    while (left < Math.min(base.length, text.length) && base[left] === text[left]) left++;
    while (
      right < Math.min(base.length, text.length) - left &&
      base.at(-right - 1) === text.at(-right - 1)
    )
      right++;
  }
  const end = text.length - right;
  const differs = base !== undefined && text !== base;
  const show = (value: string) => value.split("\n").map(visible).join("\n");
  return (
    <pre className="max-h-60 overflow-y-auto rounded-md border bg-background p-2 text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
      {differs ? (
        <>
          {show(text.slice(0, left))}
          <mark className="bg-amber-100 text-amber-950">{show(text.slice(left, end))}</mark>
          {show(text.slice(end))}
        </>
      ) : (
        show(text)
      )}
    </pre>
  );
}
function Settings({
  title,
  value,
  other,
}: {
  title: string;
  value: Sample["agent"];
  other?: string;
}) {
  return (
    <div className="grid gap-1">
      <h5 className="font-medium">
        {title} · {value ? (value.mode === "append" ? "Append" : "Replace") : "No instructions"}
      </h5>
      {value &&
        (exposed(value.text) ? <Difference text={value.text} base={other} /> : <p>Text omitted</p>)}
    </div>
  );
}
function Delivery({ records, base }: { records: DebugRecord[]; base?: string }) {
  const reused = records.some((r) => r.operation === "reuse");
  const setup = records.find(
    (r) =>
      ["session/new", "session/load", "session/resume"].includes(r.operation) &&
      r.phase === "request",
  );
  const context = records.find(
    (r) =>
      r.operation === "session/prompt" && r.phase === "request" && r.data.delivery === "context",
  );
  const state = records.find((r) => r.operation === "setup" && r.data.delivery);
  const text = (context ?? setup)?.data.blocks?.[0];
  if (reused) return <p>Warm session reused. Setup was not repeated.</p>;
  if (context || setup?.data.mode)
    return (
      <>
        <p>
          {context
            ? "User context · first prompt block"
            : setup?.operation + " · " + setup?.data.mode}
        </p>
        {exposed(text) ? <Difference text={text} base={base} /> : <p>Instruction block omitted</p>}
      </>
    );
  if (setup && state?.data.delivery === "absent") return <p>No instructions in setup</p>;
  if (setup && state?.data.delivery === "existing")
    return <p>Recovered session · existing context</p>;
  if (setup && state?.data.delivery === "context") return <p>Waiting for the first prompt block</p>;
  return <p>Setup not observed</p>;
}

function AssistantRequest({
  record,
  original,
}: {
  record: DebugRecord;
  original?: Sample["original"];
}) {
  const systems = record.data.body?.messages.filter((m) => m.role === "system");
  const text = systems?.length === 1 ? systems[0].content : undefined;
  const prompt = original?.text;
  const available = typeof text === "string" && exposed(text) && !record.data.partial;
  const compare = available && exposed(prompt);
  const appended = compare && original?.mode === "append" && text.endsWith("\n\n" + prompt);
  return (
    <div className="grid gap-1">
      <h5 className="font-medium">Pi assistant · call {record.call}</h5>
      {!available ? (
        <p>System message omitted or incomplete</p>
      ) : (
        <>
          {appended && <p>Default prefix · two line breaks · chat instructions</p>}
          {compare && !appended && (
            <p>
              {original?.mode === "replace" && text === prompt
                ? "Exact override"
                : "System text differs from chat instructions"}
            </p>
          )}
          {original === null && <p>Pi default system message</p>}
          <Difference text={text} base={compare ? prompt : undefined} />
        </>
      )}
    </div>
  );
}
function Stages({ sample, records }: { sample?: Sample; records: DebugRecord[] }) {
  const agent = sample?.agent,
    original = sample?.original;
  const known =
    sample &&
    !sample.omitted &&
    (!agent || exposed(agent.text)) &&
    (!original || exposed(original.text));
  const changed = known && (agent?.mode !== original?.mode || agent?.text !== original?.text);
  const calls = records.filter(
    (r) => r.source === "provider" && r.phase === "request" && r.purpose === "assistant",
  );
  return (
    <>
      {sample && (
        <>
          <p className="text-muted-foreground">
            Sampled at {sample.sample} · {new Date(sample.at).toISOString().slice(11, 23)} UTC
          </p>
          {sample.sample === "attachment" && sample.turnId && (
            <p>Joined mid-turn. Earlier activity is unavailable.</p>
          )}
          {changed && (
            <p className="rounded-md bg-amber-50 p-2 text-amber-900">
              Instructions changed. A new chat uses the current agent settings.
            </p>
          )}
          {!known && <p>Comparison unavailable. Text was omitted.</p>}
          <Settings
            title="Current agent"
            value={sample.agent}
            other={known ? original?.text : undefined}
          />
          <Settings
            title="Original chat"
            value={sample.original}
            other={known ? agent?.text : undefined}
          />
        </>
      )}
      {(sample?.turnId || records.length > 0) && (
        <div className="grid gap-1">
          <h5 className="font-medium">ACP delivery</h5>
          <Delivery records={records} base={known ? original?.text : undefined} />
        </div>
      )}
      {sample?.runtime === "external" ? (
        <p>Provider traffic unavailable for external programs.</p>
      ) : calls.length ? (
        calls.map((r, i) => (
          <AssistantRequest key={i} record={r} original={known ? original : undefined} />
        ))
      ) : (
        sample?.runtime === "pi" && <p>Assistant request not observed</p>
      )}
    </>
  );
}
export function DebugInstructions({ timeline }: { timeline: Timeline }) {
  const groups: { turnId?: string; sample?: Sample; records: DebugRecord[]; loss?: boolean }[] = [];
  for (const { event: e } of timeline.rows) {
    const last = groups.at(-1);
    if (e.type === "gap") groups.push({ loss: true, records: [] });
    else if (e.type === "context") groups.push({ sample: e, turnId: e.turnId, records: [] });
    else if (!last || last.loss || last.turnId !== e.turnId)
      groups.push({ turnId: e.turnId, records: [e.record] });
    else last.records.push(e.record);
  }
  return (
    <div className="min-h-0 flex-1 divide-y overflow-y-auto text-xs leading-relaxed">
      {timeline.evicted && <p className="p-3 text-amber-800">Older evidence removed</p>}
      {!groups.length && <p className="p-3">Waiting for instructions</p>}
      {groups.reverse().map((g, index) => (
        <section key={groups.length - index} className="grid min-w-0 gap-3 p-3">
          {g.turnId && <h4 className="font-mono font-medium">Turn {g.turnId.slice(0, 8)}</h4>}
          {g.loss ? (
            <p>Capture interrupted. Comparison unavailable across this gap.</p>
          ) : (
            <Stages sample={g.sample} records={g.records} />
          )}
        </section>
      ))}
    </div>
  );
}
