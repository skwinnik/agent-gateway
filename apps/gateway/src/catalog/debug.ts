import type { DebugRecord } from "@agent-gateway/protocol";
import type { DebugPayload } from "../debug-contract";
import { fixtureId } from "./fixtures";
import { reviewRequest } from "./chat";

export type DebugScenario =
  | "waiting"
  | "pi"
  | "external"
  | "telegram"
  | "partial"
  | "interrupted"
  | "unavailable"
  | "reconnected"
  | "override";
export function debugFixture(state: DebugScenario): (DebugPayload | "interrupt")[] {
  const turnId = fixtureId(23),
    processId = fixtureId(73);
  const at = Date.parse("2026-03-10T09:30:00Z");
  const live = { type: "status", status: "live" } as const;
  if (state === "unavailable")
    return [{ type: "status", status: "unavailable", reason: "daemon_unavailable" }];
  const external = state === "external" || state === "telegram";
  const late = ["partial", "interrupted", "reconnected"].includes(state);
  const agent = {
    mode: "replace",
    text: "Summarize failures first.\nUse short sentences.",
  } as const;
  const original =
    state === "override"
      ? agent
      : { mode: "append" as const, text: "Summarize failures first. \nList every check." };
  const context: DebugPayload = {
    type: "context",
    sample: late || state === "waiting" ? "attachment" : "dispatch",
    agent,
    original,
    at,
    runtime: external ? "external" : "pi",
    turnId: state === "waiting" ? undefined : turnId,
  };
  const events: (DebugPayload | "interrupt")[] = [live, context];
  if (state === "waiting") return events;
  const exchange = (details: Partial<DebugRecord>) =>
    events.push({
      type: "exchange",
      turnId,
      record: {
        source: "acp",
        operation: "session/prompt",
        phase: "request",
        at: at + events.length * 25,
        direction: "out",
        rpcId: "3",
        initiator: "daemon",
        processId,
        data: {},
        ...details,
      },
    });
  const provider = {
    source: "provider",
    operation: "chat/completions",
    purpose: "assistant",
    call: 2,
  } as const;
  if (late) {
    exchange({
      ...provider,
      phase: "chunk",
      direction: "in",
      data: { partial: true, delta: "…the deployment script." },
    });
    if (state === "partial") events.push({ type: "gap", turnId, reason: "loss" });
    else events.push("interrupt");
    if (state === "reconnected") events.push(live, context);
    return events;
  }
  if (external) {
    exchange({ data: { delivery: "context", blocks: [original.text, reviewRequest] } });
    exchange({
      operation: "session/update",
      phase: "notification",
      direction: "in",
      rpcId: undefined,
      data: {
        toolCallId: "tests",
        title: "Run workspace tests",
        status: "in_progress",
        omitted: true,
      },
    });
    exchange({
      operation: "session/request_permission",
      initiator: "agent",
      direction: "in",
      data: {
        toolCallId: "tests",
        title: "Run workspace tests",
        options: [{ name: "Run tests", kind: "allow_once", optionId: "yes" }],
      },
    });
    return events;
  }
  exchange({
    operation: "session/new",
    rpcId: "2",
    data: {
      mode: original.mode === "append" ? "append" : "override",
      blocks: [original.text],
      delivery: "native",
    },
  });
  exchange({ data: { blocks: [reviewRequest] } });
  if (state !== "override") {
    exchange({
      ...provider,
      call: 1,
      purpose: "compaction",
      data: {
        body: { model: "chat", messages: [{ role: "system", content: "Summarize the history." }] },
      },
    });
    exchange({
      ...provider,
      call: 1,
      purpose: "compaction",
      phase: "end",
      direction: "in",
      elapsedMs: 214,
      data: { httpStatus: 200, outcome: "completed" },
    });
  }
  exchange({
    ...provider,
    call: state === "override" ? 1 : 2,
    data: {
      method: "POST",
      route: "/chat/completions",
      body: {
        model: "chat",
        messages: [
          {
            role: "system",
            content:
              (original.mode === "append" ? "You are a helpful assistant.\n\n" : "") +
              original.text,
          },
          {
            role: "user",
            content: "Report " + "long-file-name-".repeat(180) + ".ts\n" + reviewRequest,
          },
        ],
      },
    },
  });
  exchange({
    ...provider,
    call: state === "override" ? 1 : 2,
    direction: "in",
    phase: "chunk",
    elapsedMs: 319,
    data: { delta: "All 12 tests passed.", finish: "stop", usage: { total_tokens: 384 } },
  });
  return events;
}
