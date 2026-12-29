// Application-local consumed shapes, pinned to microsoft/agent-host-protocol
// 47e5e83367002182b13cbd5acb6587790edda77a. Optional unused metadata stays opaque.
export type ObjectValue = Readonly<Record<string, unknown>>;
export type RootState = ObjectValue & { agents: readonly ObjectValue[] };
export type ChatSummary = ObjectValue & { resource: string; title: string; status?: number };
export type SessionSummary = ObjectValue & {
  resource: string;
  provider: string;
  title: string;
  status: number;
  createdAt: string;
  modifiedAt: string;
  chats?: readonly ChatSummary[];
};
export type SessionState = ObjectValue & {
  provider: string;
  title: string;
  status: number;
  lifecycle: string;
  chats: readonly ChatSummary[];
  activeClients: readonly ObjectValue[];
  inputNeeded?: readonly PendingInput[];
};
export type PendingInput = ObjectValue & { id: string; chat: string; kind: string };
export type ChatState = ObjectValue & {
  resource: string;
  title: string;
  status: number;
  modifiedAt: string;
  turns: readonly ObjectValue[];
  activeTurn?: ObjectValue;
};
export type ObservationState = RootState | SessionState | ChatState;
export type Snapshot = Readonly<{ resource: string; state: ObservationState; fromSeq: number }>;
export type SourceEvent = Readonly<{ method: string; params: ObjectValue }>;
export const ROOT = "ahp-root://";
export const WIRE_BYTES = 1_048_576;
export const SOURCE_BYTES = 8_388_608;
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function string(value: unknown): value is string {
  return typeof value === "string";
}
export function nonempty(value: unknown): value is string {
  return string(value) && value.length > 0;
}
export function integer(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
export function array<T>(value: unknown, check: (entry: unknown) => entry is T): value is T[] {
  return Array.isArray(value) && value.every(check);
}
export function resource(value: unknown): value is string {
  return string(value) && (value === ROOT || /^ahp-(session|chat):\/[^\s]+$/.test(value));
}
function optional(value: unknown, check: (entry: unknown) => boolean): boolean {
  return value === undefined || check(value);
}
function markdown(value: unknown): boolean {
  return string(value) || (record(value) && string(value.markdown));
}
function timestamp(value: unknown): value is string {
  return (
    string(value) &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}
function interactivity(value: unknown): boolean {
  return value === "full" || value === "read-only" || value === "hidden";
}
function model(value: unknown): value is ObjectValue {
  return record(value) && nonempty(value.id) && nonempty(value.provider) && string(value.name);
}
function agent(value: unknown): value is ObjectValue {
  if (
    !record(value) ||
    !nonempty(value.provider) ||
    !string(value.displayName) ||
    !string(value.description) ||
    !array(value.models, model)
  )
    return false;
  if (value.capabilities !== undefined) {
    if (!record(value.capabilities)) return false;
    for (const key of ["multipleChats", "multipleWorkingDirectories"]) {
      const cap = value.capabilities[key];
      if (cap !== undefined && !record(cap)) return false;
    }
  }
  return optional(value.protectedResources, (items) =>
    array(
      items,
      (item): item is ObjectValue =>
        record(item) &&
        nonempty(item.resource) &&
        optional(item.required, (x) => typeof x === "boolean"),
    ),
  );
}
export function isRoot(value: unknown): value is RootState {
  return (
    record(value) &&
    array(value.agents, agent) &&
    new Set(value.agents.map((entry) => entry.provider)).size === value.agents.length
  );
}
export function isChatSummary(value: unknown): value is ChatSummary {
  return (
    record(value) &&
    resource(value.resource) &&
    value.resource.startsWith("ahp-chat:/") &&
    string(value.title) &&
    optional(value.status, integer) &&
    optional(value.interactivity, interactivity) &&
    optional(value.provider, nonempty)
  );
}
export function isSummary(value: unknown): value is SessionSummary {
  return (
    record(value) &&
    resource(value.resource) &&
    value.resource.startsWith("ahp-session:/") &&
    nonempty(value.provider) &&
    string(value.title) &&
    integer(value.status) &&
    timestamp(value.createdAt) &&
    timestamp(value.modifiedAt) &&
    optional(value.chats, (x) => array(x, isChatSummary) && x.length <= 64) &&
    optional(value.defaultChat, resource)
  );
}
export function isInputAnswer(value: unknown): value is ObjectValue {
  if (!record(value)) return false;
  if (value.state === "skipped") return optional(value.freeformValues, (v) => array(v, string));
  if (value.state !== "draft" && value.state !== "submitted") return false;
  const answer = value.value;
  if (!record(answer)) return false;
  switch (answer.kind) {
    case "text":
      return string(answer.value);
    case "number":
      return typeof answer.value === "number" && Number.isFinite(answer.value);
    case "boolean":
      return typeof answer.value === "boolean";
    case "selected":
    case "selected-many":
      return (
        (answer.kind === "selected" ? string(answer.value) : array(answer.value, string)) &&
        optional(answer.freeformValues, (v) => array(v, string))
      );
    default:
      return false;
  }
}
export function isInputAnswers(value: unknown): value is ObjectValue {
  return record(value) && Object.values(value).every(isInputAnswer);
}
export function isInputRequest(value: unknown): value is ObjectValue {
  if (
    !record(value) ||
    !nonempty(value.id) ||
    !optional(value.message, string) ||
    !optional(value.url, string) ||
    !optional(value.answers, isInputAnswers)
  )
    return false;
  return optional(value.questions, (questions) =>
    array(questions, (q): q is ObjectValue => {
      if (!record(q) || !nonempty(q.id) || !string(q.message)) return false;
      if (["text", "number", "integer", "boolean"].includes(String(q.kind))) return true;
      return (
        (q.kind === "single-select" || q.kind === "multi-select") &&
        array(q.options, (o): o is ObjectValue => record(o) && nonempty(o.id) && string(o.label))
      );
    }),
  );
}
export function isTool(value: unknown): value is ObjectValue {
  if (
    !record(value) ||
    !nonempty(value.toolCallId) ||
    !string(value.toolName) ||
    !string(value.displayName)
  )
    return false;
  if (
    value.contributor !== undefined &&
    (!record(value.contributor) ||
      !(value.contributor.kind === "client"
        ? nonempty(value.contributor.clientId)
        : value.contributor.kind === "mcp" && nonempty(value.contributor.customizationId)))
  )
    return false;
  if (value.status === "streaming") return optional(value.invocationMessage, markdown);
  if (!markdown(value.invocationMessage)) return false;
  if (value.status === "pending-confirmation") return true;
  if (value.status === "cancelled")
    return ["denied", "skipped", "result-denied"].includes(String(value.reason));
  if (!["not-needed", "user-action", "setting"].includes(String(value.confirmed))) return false;
  if (value.status === "running") return true;
  if (value.status === "auth-required")
    return (
      record(value.contributor) &&
      value.contributor.kind === "mcp" &&
      record(value.auth) &&
      ["required", "expired", "insufficientScope"].includes(String(value.auth.reason)) &&
      record(value.auth.resource) &&
      nonempty(value.auth.resource.resource)
    );
  return (
    (value.status === "pending-result-confirmation" || value.status === "completed") &&
    typeof value.success === "boolean" &&
    markdown(value.pastTenseMessage)
  );
}
export function isPending(value: unknown): value is PendingInput {
  if (
    !record(value) ||
    !nonempty(value.id) ||
    !resource(value.chat) ||
    !value.chat.startsWith("ahp-chat:/")
  )
    return false;
  if (value.kind === "chatInput") return isInputRequest(value.request);
  if (!nonempty(value.turnId) || !isTool(value.toolCall)) return false;
  if (value.kind === "toolConfirmation")
    return (
      value.toolCall.status === "pending-confirmation" ||
      value.toolCall.status === "pending-result-confirmation"
    );
  if (value.kind === "toolAuthentication") return value.toolCall.status === "auth-required";
  return (
    value.kind === "toolClientExecution" &&
    nonempty(value.clientId) &&
    value.toolCall.status === "running"
  );
}
export function isSession(value: unknown): value is SessionState {
  if (
    !record(value) ||
    !nonempty(value.provider) ||
    !string(value.title) ||
    !integer(value.status) ||
    !["creating", "ready", "failed"].includes(String(value.lifecycle))
  )
    return false;
  if (
    !array(value.chats, isChatSummary) ||
    value.chats.length > 64 ||
    !value.chats.every((c) => integer(c.status) && timestamp(c.modifiedAt)) ||
    new Set(value.chats.map((c) => c.resource)).size !== value.chats.length
  )
    return false;
  const members = new Set(value.chats.map((c) => c.resource));
  return (
    optional(value.defaultChat, (x) => string(x) && members.has(x)) &&
    array(
      value.activeClients,
      (x): x is ObjectValue =>
        record(x) &&
        nonempty(x.clientId) &&
        array(x.tools, (t): t is ObjectValue => record(t) && nonempty(t.name)),
    ) &&
    optional(
      value.inputNeeded,
      (x) =>
        array(x, isPending) &&
        x.length <= 256 &&
        new Set(x.map((r) => r.id)).size === x.length &&
        x.every((r) => members.has(r.chat)),
    )
  );
}
export function isMessage(value: unknown): value is ObjectValue {
  return (
    record(value) &&
    string(value.text) &&
    record(value.origin) &&
    ["user", "agent", "tool", "automation", "systemNotification"].includes(
      String(value.origin.kind),
    )
  );
}
export function isPart(value: unknown): value is ObjectValue {
  if (!record(value)) return false;
  switch (value.kind) {
    case "markdown":
    case "reasoning":
      return nonempty(value.id) && string(value.content);
    case "contentRef":
      return nonempty(value.uri);
    case "toolCall":
      return isTool(value.toolCall);
    case "inputRequest":
      return (
        isInputRequest(value.request) &&
        optional(value.response, (v) => v === "accept" || v === "decline" || v === "cancel")
      );
    case "systemNotification":
      return markdown(value.content);
    case "error":
      return record(value.error) && string(value.error.errorType) && string(value.error.message);
    default:
      return false;
  }
}
export function isActiveTurn(value: unknown): value is ObjectValue {
  return (
    record(value) &&
    nonempty(value.id) &&
    timestamp(value.startedAt) &&
    isMessage(value.message) &&
    array(value.responseParts, isPart)
  );
}
export function isChat(value: unknown): value is ChatState {
  return (
    isChatSummary(value) &&
    integer(value.status) &&
    timestamp(value.modifiedAt) &&
    array(
      value.turns,
      (turn): turn is ObjectValue =>
        record(turn) &&
        nonempty(turn.id) &&
        isMessage(turn.message) &&
        ["complete", "cancelled", "error"].includes(String(turn.state)) &&
        turn.isDeferred !== true &&
        array(turn.responseParts, isPart),
    ) &&
    optional(value.activeTurn, isActiveTurn) &&
    optional(value.turnsNextCursor, string)
  );
}
export function checkedState(channel: string, value: unknown): ObservationState {
  if (channel === ROOT && isRoot(value)) return value;
  if (channel.startsWith("ahp-session:/") && isSession(value)) return value;
  if (channel.startsWith("ahp-chat:/") && isChat(value) && value.resource === channel) return value;
  throw new Error("Invalid observation state");
}
export function encodedBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}
// JSON ownership boundary also rejects cycles, non-finite numbers and executable values.
export function copyJson(value: unknown): unknown {
  const text = JSON.stringify(value, (_key, item: unknown) => {
    if (
      typeof item === "function" ||
      typeof item === "symbol" ||
      typeof item === "bigint" ||
      (typeof item === "number" && !Number.isFinite(item))
    )
      throw new Error("Invalid JSON state");
    return item;
  });
  if (text === undefined || Buffer.byteLength(text) > SOURCE_BYTES)
    throw new Error("Observation limit");
  const result: unknown = JSON.parse(text);
  return result;
}
