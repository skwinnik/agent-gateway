import { z } from "zod";
import { owner, sameInstance, sessionLimits } from "./sessions";

export const debugLimits = {
  event: 512 * 1024,
  fragment: 24 * 1024,
  assembly: 5000,
  lease: 30000,
  buffer: 1024 * 1024,
  viewers: 32,
};
const bytes = (s: string) => new TextEncoder().encode(s).length;
const uuid = z.uuidv4();
const text = z
  .string()
  .max(131072)
  .regex(/^(?:[\n\r\t]|[^\p{Cc}\u202a-\u202e\u2066-\u2069])*$/u);
const label = text.max(2048);
const count = z.int().nonnegative();
const ms = z.number().nonnegative();
export const debugInstructions = z.strictObject({ mode: z.enum(["append", "replace"]), text });
export const debugBody = z.strictObject({
  model: label,
  messages: z
    .array(
      z.strictObject({
        role: z.enum(["system", "user", "assistant", "developer"]),
        content: z.union([
          text,
          z.array(z.strictObject({ type: z.literal("text"), text })).max(1024),
        ]),
      }),
    )
    .max(4096),
  stream: z.boolean().optional(),
  stream_options: z.strictObject({ include_usage: z.boolean() }).optional(),
  temperature: z.number().optional(),
  max_tokens: count.optional(),
  max_completion_tokens: count.optional(),
  top_p: z.number().optional(),
  frequency_penalty: z.number().optional(),
  presence_penalty: z.number().optional(),
  store: z.boolean().optional(),
});
export const debugData = z.strictObject({
  omitted: z.boolean().optional(),
  partial: z.boolean().optional(),
  sessionId: label.optional(),
  messageId: label.optional(),
  inputId: label.optional(),
  mode: z.enum(["append", "override"]).optional(),
  instructions: debugInstructions.nullable().optional(),
  modes: z
    .array(z.enum(["append", "replace"]))
    .max(2)
    .optional(),
  delivery: z.enum(["native", "context", "absent", "existing"]).optional(),
  blocks: z.array(text).max(64).optional(),
  text: text.optional(),
  toolCallId: label.optional(),
  title: label.optional(),
  kind: label.optional(),
  status: label.optional(),
  options: z
    .array(z.strictObject({ optionId: label, name: label, kind: label }))
    .max(32)
    .optional(),
  permissionId: label.optional(),
  optionId: label.optional(),
  outcome: label.optional(),
  reason: label.optional(),
  replay: z.boolean().optional(),
  method: z.literal("POST").optional(),
  route: z.literal("/chat/completions").optional(),
  body: debugBody.optional(),
  httpStatus: z.int().min(100).max(599).optional(),
  delta: text.optional(),
  finish: label.optional(),
  firstContentMs: ms.optional(),
  usage: z
    .strictObject({
      prompt_tokens: count.optional(),
      completion_tokens: count.optional(),
      total_tokens: count.optional(),
    })
    .optional(),
});
export type DebugData = z.infer<typeof debugData>;
export const debugRecord = z.strictObject({
  source: z.enum(["gateway", "acp", "provider"]),
  direction: z.enum(["out", "in", "local"]),
  operation: z.enum([
    "sessions.start",
    "sessions.decide",
    "sessions.cancel",
    "sessions.steer",
    "sessions.continue",
    "sessions.prompt",
    "sessions.progress",
    "sessions.ack",
    "create",
    "replace",
    "recover",
    "reuse",
    "setup",
    "initialize",
    "session/new",
    "session/resume",
    "session/load",
    "session/prompt",
    "session/update",
    "session/request_permission",
    "session/cancel",
    "session/close",
    "_session/steering",
    "chat/completions",
  ]),
  phase: z.enum(["request", "response", "notification", "error", "chunk", "end", "state", "gap"]),
  at: count.max(8640000000000000),
  elapsedMs: ms.optional(),
  processId: uuid.optional(),
  rpcId: label.optional(),
  initiator: z.enum(["daemon", "agent"]).optional(),
  call: count.positive().optional(),
  purpose: z.enum(["assistant", "compaction"]).optional(),
  data: debugData,
});
export type DebugRecord = z.infer<typeof debugRecord>;
export const observation = debugRecord.refine(
  (r) =>
    r.source !== "gateway" &&
    !!r.processId &&
    (r.source === "provider"
      ? !!r.call && !!r.purpose && !!r.rpcId && r.operation === "chat/completions"
      : !r.operation.startsWith("sessions.") && r.operation !== "chat/completions") &&
    bytes(JSON.stringify(r)) <= debugLimits.event,
);
export const debugScope = owner.omit({ turnId: true }).extend({ subscriptionId: uuid });
export type DebugScope = z.infer<typeof debugScope>;
export function matchesScope(scope: DebugScope, candidate: DebugScope | z.infer<typeof owner>) {
  return (
    sameInstance(scope, candidate) &&
    scope.conversationId === candidate.conversationId &&
    scope.environmentRevision === candidate.environmentRevision &&
    (!("subscriptionId" in candidate) || scope.subscriptionId === candidate.subscriptionId)
  );
}
const rpc = { jsonrpc: z.literal("2.0") };
const subscribe = debugScope.extend({ boundary: uuid });
export const debugControl = z.discriminatedUnion("method", [
  z.strictObject({ ...rpc, method: z.literal("debug.subscribe"), params: subscribe }),
  z.strictObject({ ...rpc, method: z.literal("debug.unsubscribe"), params: debugScope }),
]);
export type DebugControl = z.infer<typeof debugControl>;
const scoped = debugScope.extend({ turnId: uuid, observationId: uuid });
const parts = Math.ceil(debugLimits.event / debugLimits.fragment);
export const debugPart = scoped
  .extend({
    index: count.max(parts - 1),
    total: count.positive().max(parts),
    fragment: z.string().min(1).max(debugLimits.fragment),
  })
  .refine((p) => p.index < p.total && bytes(p.fragment) <= debugLimits.fragment * 4);
export const debugReply = z
  .discriminatedUnion("method", [
    z.strictObject({ ...rpc, method: z.literal("debug.ready"), params: subscribe }),
    z.strictObject({ ...rpc, method: z.literal("debug.event"), params: debugPart }),
    z.strictObject({ ...rpc, method: z.literal("debug.gap"), params: scoped }),
  ])
  .refine((frame) => bytes(JSON.stringify(frame)) <= sessionLimits.frame);
export type DebugReply = z.infer<typeof debugReply>;
type Part = z.infer<typeof debugPart>;

export function* fragmentRecord(
  scope: DebugScope,
  turnId: string,
  record: DebugRecord,
): Generator<DebugReply> {
  const base = { ...scope, turnId, observationId: crypto.randomUUID() };
  const raw = JSON.stringify(record);
  if (bytes(raw) > debugLimits.event || !observation.safeParse(record).success) {
    yield { jsonrpc: "2.0", method: "debug.gap", params: base };
    return;
  }
  const size = debugLimits.fragment,
    total = Math.ceil(raw.length / size);
  for (let index = 0; index < total; index++) {
    yield {
      jsonrpc: "2.0",
      method: "debug.event",
      params: { ...base, index, total, fragment: raw.slice(index * size, (index + 1) * size) },
    };
  }
}

// WSS preserves order. Keep at most one incomplete observation per subscription.
export class DebugAssembly {
  private current?: { first: Part; next: number; raw: string; expires: number };
  constructor(
    private scope: DebugScope,
    private gap: (turnId: string) => void,
  ) {}
  expire(now = Date.now()) {
    if (this.current && now >= this.current.expires) this.drop();
  }
  private drop() {
    if (this.current) this.gap(this.current.first.turnId);
    this.current = undefined;
  }
  push(part: Part, now = Date.now()) {
    if (!matchesScope(this.scope, part)) return;
    this.expire(now);
    if (part.index === 0) {
      this.drop();
      this.current = { first: part, next: 0, raw: "", expires: now + debugLimits.assembly };
    }
    const state = this.current;
    if (!state) {
      this.gap(part.turnId);
      return;
    }
    if (
      state.first.observationId !== part.observationId ||
      state.first.turnId !== part.turnId ||
      state.first.total !== part.total ||
      part.index !== state.next++ ||
      bytes((state.raw += part.fragment)) > debugLimits.event
    ) {
      this.drop();
      return;
    }
    if (state.next !== part.total) return;
    this.current = undefined;
    try {
      return observation.parse(JSON.parse(state.raw));
    } catch {
      this.gap(part.turnId);
      return;
    }
  }
}
