// Consumed wire shapes pinned to microsoft/agent-host-protocol
// 47e5e83367002182b13cbd5acb6587790edda77a. This is a local projection, not an SDK.
export type Fields = Record<string, unknown>;
export type ChatSummary = Fields & {
  resource: string;
  title: string;
  status?: number;
  provider?: string;
  interactivity?: string;
};
export type Summary = Fields & {
  resource: string;
  provider: string;
  title: string;
  status: number;
  createdAt: string;
  modifiedAt: string;
  chats?: ChatSummary[];
  defaultChat?: string;
};
export type Pending = Fields & {
  id: string;
  chat: string;
  kind: string;
  request?: Fields;
  toolCall?: Fields;
  turnId?: string;
  clientId?: string;
};
export type Session = Fields & {
  provider: string;
  title: string;
  status: number;
  lifecycle: string;
  chats: ChatSummary[];
  inputNeeded?: Pending[];
  defaultChat?: string;
};
export type Part = Fields & { kind: string };
export type Turn = Fields & { id: string; message: Fields; responseParts: Part[] };
export type Chat = ChatSummary & {
  status: number;
  modifiedAt: string;
  turns: Turn[];
  activeTurn?: Turn;
  turnsNextCursor?: string;
};
export type Backend = Fields & {
  provider: string;
  capabilities?: Fields;
  protectedResources?: Fields[];
};
export type Root = { agents: Backend[] };
export type State = Root | Session | Chat;
export type Snapshot = { resource: string; fromSeq: number; state: State };
export type Envelope = {
  channel: string;
  serverSeq: number;
  action: Fields & { type: string };
  rejectionReason?: string;
};
export const ROOT = "ahp-root://";
export const object = (v: unknown): v is Fields =>
  v !== null && typeof v === "object" && !Array.isArray(v);
export const string = (v: unknown): v is string => typeof v === "string";
export const oneOf = (value: unknown, choices: readonly string[]): value is string =>
  string(value) && choices.includes(value);
export const sequence = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export const uri = (v: unknown, kind: "session" | "chat"): v is string =>
  string(v) && v.startsWith(`ahp-${kind}:/`) && v.length > kind.length + 6;
const optional = (v: unknown, check: (v: unknown) => boolean): boolean =>
  v === undefined || check(v);
const strings = (v: Fields, keys: string[]): boolean => keys.every((k) => string(v[k]));
const array = (v: unknown, max: number, check: (v: unknown) => boolean): boolean =>
  Array.isArray(v) && v.length <= max && v.every(check);
const unique = (values: { resource: string }[]): boolean =>
  new Set(values.map((v) => v.resource)).size === values.length;
const markdown = (v: unknown): boolean => string(v) || (object(v) && string(v.markdown));
const error = (v: unknown): boolean => object(v) && strings(v, ["errorType", "message"]);
const message = (v: unknown): v is Fields =>
  object(v) &&
  string(v.text) &&
  object(v.origin) &&
  oneOf(v.origin.kind, ["user", "agent", "tool", "automation", "systemNotification"]);
const auth = (v: unknown): boolean =>
  object(v) &&
  oneOf(v.reason, ["required", "expired", "insufficientScope"]) &&
  object(v.resource) &&
  string(v.resource.resource);
function toolContent(v: unknown): boolean {
  if (!object(v)) return false;
  switch (v.type) {
    case "text":
      return string(v.text);
    case "embeddedResource":
      return strings(v, ["data", "contentType"]);
    case "resource":
      return string(v.uri);
    case "terminal":
    case "subagent":
      return strings(v, ["resource", "title"]);
    case "fileEdit":
      return (
        optional(
          v.before,
          (side) =>
            object(side) && string(side.uri) && object(side.content) && string(side.content.uri),
        ) &&
        optional(
          v.after,
          (side) =>
            object(side) && string(side.uri) && object(side.content) && string(side.content.uri),
        )
      );
    default:
      return false;
  }
}
export function answer(v: unknown): boolean {
  if (!object(v)) return false;
  if (v.state === "skipped") return true;
  if (!oneOf(v.state, ["draft", "submitted"]) || !object(v.value)) return false;
  const a = v.value;
  switch (a.kind) {
    case "text":
    case "selected":
      return string(a.value);
    case "number":
      return typeof a.value === "number" && Number.isFinite(a.value);
    case "boolean":
      return typeof a.value === "boolean";
    case "selected-many":
      return array(a.value, 256, string);
    default:
      return false;
  }
}
export function tool(v: unknown): v is Fields {
  if (!object(v) || !strings(v, ["toolCallId", "toolName", "displayName", "status"])) return false;
  if (
    !optional(
      v.contributor,
      (c) =>
        object(c) &&
        ((c.kind === "client" && string(c.clientId)) ||
          (c.kind === "mcp" && string(c.customizationId))),
    ) ||
    !optional(v.toolInput, (i) => string(i) || (object(i) && string(i.uri))) ||
    !optional(v.content, (c) => array(c, 4096, toolContent)) ||
    !optional(v.options, (o) =>
      array(
        o,
        256,
        (x) => object(x) && strings(x, ["id", "label"]) && oneOf(x.kind, ["approve", "deny"]),
      ),
    )
  )
    return false;
  if (v.status === "streaming")
    return optional(v.partialInput, string) && optional(v.invocationMessage, markdown);
  if (!markdown(v.invocationMessage)) return false;
  if (v.status === "pending-confirmation") return true;
  if (v.status === "cancelled") return oneOf(v.reason, ["denied", "skipped", "result-denied"]);
  if (!oneOf(v.confirmed, ["not-needed", "user-action", "setting"])) return false;
  if (v.status === "running") return true;
  if (v.status === "auth-required")
    return (
      object(v.contributor) &&
      v.contributor.kind === "mcp" &&
      string(v.contributor.customizationId) &&
      auth(v.auth)
    );
  return (
    oneOf(v.status, ["completed", "pending-result-confirmation"]) &&
    typeof v.success === "boolean" &&
    markdown(v.pastTenseMessage)
  );
}
function question(v: unknown): boolean {
  if (!object(v) || !strings(v, ["id", "message", "kind"])) return false;
  if (oneOf(v.kind, ["text", "number", "integer", "boolean"])) return true;
  return (
    oneOf(v.kind, ["single-select", "multi-select"]) &&
    array(v.options, 256, (o) => object(o) && strings(o, ["id", "label"]))
  );
}
export const answers = (v: unknown): v is Fields =>
  object(v) && Object.keys(v).length <= 256 && Object.values(v).every(answer);
export const request = (v: unknown): v is Fields =>
  object(v) &&
  string(v.id) &&
  optional(v.questions, (q) => array(q, 256, question)) &&
  optional(v.answers, answers);
export function pending(v: unknown): v is Pending {
  if (!object(v) || !string(v.id) || !uri(v.chat, "chat")) return false;
  if (v.kind === "chatInput") return request(v.request);
  if (!string(v.turnId) || !tool(v.toolCall)) return false;
  if (v.kind === "toolConfirmation")
    return oneOf(v.toolCall.status, ["pending-confirmation", "pending-result-confirmation"]);
  if (v.kind === "toolAuthentication") return v.toolCall.status === "auth-required";
  return (
    v.kind === "toolClientExecution" &&
    string(v.clientId) &&
    v.toolCall.status === "running" &&
    object(v.toolCall.contributor) &&
    v.toolCall.contributor.kind === "client" &&
    v.toolCall.contributor.clientId === v.clientId
  );
}
export function part(v: unknown): v is Part {
  if (!object(v)) return false;
  switch (v.kind) {
    case "markdown":
    case "reasoning":
      return strings(v, ["id", "content"]);
    case "contentRef":
      return string(v.uri);
    case "toolCall":
      return tool(v.toolCall);
    case "inputRequest":
      return request(v.request);
    case "error":
      return error(v.error);
    case "systemNotification":
      return markdown(v.content);
    default:
      return false;
  }
}
function turn(v: unknown, active = false): v is Turn {
  return (
    object(v) &&
    string(v.id) &&
    message(v.message) &&
    (active ? string(v.startedAt) : oneOf(v.state, ["complete", "cancelled", "error"])) &&
    array(v.responseParts, 4096, part)
  );
}
export function chatSummary(v: unknown, full = false): v is ChatSummary {
  return (
    object(v) &&
    uri(v.resource, "chat") &&
    string(v.title) &&
    (full ? sequence(v.status) && string(v.modifiedAt) : optional(v.status, sequence)) &&
    optional(v.provider, string) &&
    optional(v.interactivity, (i) => oneOf(i, ["full", "read-only", "hidden"]))
  );
}
export function summary(v: unknown): v is Summary {
  return (
    object(v) &&
    uri(v.resource, "session") &&
    strings(v, ["provider", "title", "createdAt", "modifiedAt"]) &&
    sequence(v.status) &&
    optional(
      v.chats,
      (c) =>
        Array.isArray(c) &&
        c.length <= 64 &&
        c.every((x) => chatSummary(x)) &&
        unique(c) &&
        (v.defaultChat === undefined || c.some((x) => x.resource === v.defaultChat)),
    ) &&
    optional(v.defaultChat, (c) => uri(c, "chat"))
  );
}
export function session(v: unknown): v is Session {
  if (
    !object(v) ||
    !strings(v, ["provider", "title"]) ||
    !sequence(v.status) ||
    !oneOf(v.lifecycle, ["creating", "ready", "failed"]) ||
    !Array.isArray(v.chats) ||
    v.chats.length > 64 ||
    !v.chats.every((c) => chatSummary(c, true)) ||
    !unique(v.chats) ||
    !array(
      v.activeClients,
      256,
      (c) =>
        object(c) && string(c.clientId) && array(c.tools, 256, (t) => object(t) && string(t.name)),
    ) ||
    !optional(v.inputNeeded, (p) => array(p, 256, pending))
  )
    return false;
  if (v.defaultChat !== undefined && !v.chats.some((c) => c.resource === v.defaultChat))
    return false;
  const chats = v.chats;
  if (
    Array.isArray(v.inputNeeded) &&
    (!v.inputNeeded.every((p) => pending(p) && chats.some((c) => c.resource === p.chat)) ||
      new Set(v.inputNeeded.map((p) => (object(p) ? p.id : undefined))).size !==
        v.inputNeeded.length)
  )
    return false;
  return true;
}
export function chat(v: unknown): v is Chat {
  return (
    chatSummary(v, true) &&
    object(v) &&
    Array.isArray(v.turns) &&
    v.turns.length <= 4096 &&
    v.turns.every((t) => turn(t)) &&
    optional(v.activeTurn, (t) => turn(t, true)) &&
    optional(v.turnsNextCursor, string)
  );
}
export function root(v: unknown): v is Root {
  return (
    object(v) &&
    array(
      v.agents,
      1024,
      (a) =>
        object(a) &&
        strings(a, ["provider", "displayName", "description"]) &&
        array(a.models, 4096, (m) => object(m) && strings(m, ["id", "provider", "name"])) &&
        optional(a.capabilities, object) &&
        optional(a.protectedResources, (p) =>
          array(
            p,
            256,
            (r) =>
              object(r) &&
              string(r.resource) &&
              optional(r.required, (x) => typeof x === "boolean"),
          ),
        ),
    )
  );
}
export function snapshot(v: unknown): Snapshot | undefined {
  if (!object(v) || !string(v.resource) || !sequence(v.fromSeq)) return;
  const state = v.state;
  if (
    (v.resource === ROOT && root(state)) ||
    (uri(v.resource, "session") && session(state)) ||
    (uri(v.resource, "chat") && chat(state) && state.resource === v.resource)
  )
    return { resource: v.resource, fromSeq: v.fromSeq, state };
  return;
}
export function envelope(v: unknown): v is Envelope {
  return (
    object(v) &&
    string(v.channel) &&
    sequence(v.serverSeq) &&
    object(v.action) &&
    string(v.action.type) &&
    optional(v.rejectionReason, string) &&
    optional(v.origin, (o) => object(o) && string(o.clientId) && sequence(o.clientSeq))
  );
}
export function patchSummary(old: Summary, changes: Fields): Summary | undefined {
  const next = {
    ...old,
    ...changes,
    resource: old.resource,
    provider: old.provider,
    createdAt: old.createdAt,
  };
  return summary(next) ? next : undefined;
}
export function stateBytes(value: unknown): number {
  // Count the retained JSON representation without allocating a composite string.
  // All callers reject observations above this cap; precise excess size is irrelevant.
  const limit = 8388608;
  const pending: unknown[] = [value];
  let bytes = 0;
  while (pending.length) {
    const item = pending.pop();
    if (item === null || item === undefined) bytes += 4;
    else if (typeof item === "string") {
      if (item.length > limit) return limit + 1;
      bytes += Buffer.byteLength(JSON.stringify(item));
    } else if (typeof item === "number") bytes += Number.isFinite(item) ? String(item).length : 4;
    else if (typeof item === "boolean") bytes += item ? 4 : 5;
    else if (Array.isArray(item)) {
      bytes += 2 + Math.max(0, item.length - 1);
      for (const child of item) pending.push(child);
    } else if (object(item)) {
      const entries = Object.entries(item).filter(([, v]) => v !== undefined);
      bytes += 2 + Math.max(0, entries.length - 1);
      for (const [key, child] of entries) {
        bytes += Buffer.byteLength(JSON.stringify(key)) + 1;
        pending.push(child);
      }
    } else return limit + 1;
    if (bytes > limit) return limit + 1;
  }
  return bytes;
}
export function immutable<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}
