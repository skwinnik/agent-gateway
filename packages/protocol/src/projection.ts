import { z } from "zod";
import type { Instructions, ProviderSettings } from "./assistants";
import type { SessionCommand } from "./sessions";
import { debugBody, debugData, debugInstructions, type DebugData } from "./debug";

const credential =
  /(?:\b(?:dk|st)_[\w-]{8}|sk-[\w-]{8}|bearer\s+\S|(?:authorization|password|api[_-]?key|token|secret)\s*[=:]\s*\S)/i;
const hidden = "[omitted]";
export function providerSecrets(settings?: ProviderSettings) {
  return settings
    ? [
        settings.key,
        ...settings.headers.map((h) => h.value),
        settings.auth.mode === "custom" ? settings.auth.prefix : undefined,
      ].filter((s): s is string => !!s)
    : [];
}

// A carry is local to one stream. Keep only the suffix actually disclosed,
// so concatenating the visible chunks cannot complete a withheld credential.
export class DebugFilter {
  private tails = new Map<string, string>();
  private length: number;
  omitted = false;
  constructor(private secrets: string[] = []) {
    this.length = secrets.reduce((n, s) => Math.max(n, s.length), 128);
  }
  safe(value: string, stream?: string) {
    const joined = stream ? (this.tails.get(stream) ?? "") + value : value;
    if (
      value.length > 131072 ||
      this.length > 8192 ||
      credential.test(joined) ||
      /(?![\n\r\t])[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value) ||
      this.secrets.some((s) => s && joined.includes(s))
    ) {
      this.omitted = true;
      return hidden;
    }
    if (stream) this.tails.set(stream, joined.slice(-this.length));
    return value;
  }
  instructions(value?: Instructions) {
    if (!value) return null;
    const parsed = debugInstructions.safeParse(value);
    if (!parsed.success) {
      this.omitted = true;
      return { mode: value.mode, text: hidden };
    }
    return { mode: value.mode, text: this.safe(value.text) };
  }
  data(input: DebugData): DebugData {
    const parsed = debugData.safeParse(input);
    if (!parsed.success) return { omitted: true };
    this.omitted = false;
    const d = parsed.data;
    for (const k of [
      "text",
      "delta",
      "sessionId",
      "messageId",
      "toolCallId",
      "title",
      "optionId",
      "kind",
      "status",
      "outcome",
      "reason",
      "finish",
    ] as const) {
      const value = d[k];
      if (value !== undefined) d[k] = this.safe(value, k);
    }
    if (d.instructions) d.instructions = this.instructions(d.instructions);
    if (d.blocks) d.blocks = d.blocks.map((v) => this.safe(v, "blocks"));
    if (d.options)
      d.options = d.options.map((o) => ({
        name: this.safe(o.name, "optionName"),
        optionId: this.safe(o.optionId, "optionId"),
        kind: this.safe(o.kind, "optionKind"),
      }));
    if (d.body) {
      d.body.model = this.safe(d.body.model);
      d.body.messages = d.body.messages.map((m) => ({
        ...m,
        content:
          typeof m.content === "string"
            ? this.safe(m.content, "content")
            : m.content.map((b) => ({ ...b, text: this.safe(b.text, "content") })),
      }));
    }
    if (this.omitted) d.omitted = true;
    return d;
  }
}
export function debugDispatch(command: SessionCommand, filter: DebugFilter) {
  const p = command.params;
  return filter.data({
    ...("text" in p && { text: p.text }),
    ...("permissionId" in p && { permissionId: p.permissionId, optionId: p.optionId }),
    ...("inputId" in p && { inputId: p.inputId }),
    ...(command.method === "sessions.start" && {
      instructions: "instructions" in p ? (p.instructions ?? null) : null,
    }),
    ...("pi" in p && { omitted: true }),
  });
}

const tool = z.object({
  toolCallId: z.string(),
  title: z.string().nullish(),
  kind: z.string().nullish(),
  status: z.string().nullish(),
});
const options = z
  .array(z.object({ optionId: z.string(), name: z.string(), kind: z.string() }))
  .max(32);
const blocks = z.array(z.object({ type: z.literal("text"), text: z.string() })).max(64);
const system = z.object({ mode: z.enum(["append", "override"]), content: blocks });
const update = z.object({
  sessionUpdate: z.string(),
  messageId: z.string().nullish(),
  content: z.unknown().optional(),
});
const decision = z.object({
  outcome: z.enum(["cancelled", "selected"]),
  optionId: z.string().optional(),
});
const object = z.record(z.string(), z.unknown());
export function debugAcp(raw: unknown, filter: DebugFilter): DebugData {
  const input = object.safeParse(raw).data;
  if (!input) return { omitted: true };
  const data: DebugData = {};
  const allowed = new Set([
    "sessionId",
    "systemPrompt",
    "prompt",
    "stopReason",
    "options",
    "toolCall",
    "outcome",
    "update",
  ]);
  if (Object.keys(input).some((k) => !allowed.has(k))) data.omitted = true;
  if (typeof input.sessionId === "string") data.sessionId = input.sessionId;
  if (typeof input.stopReason === "string") data.reason = input.stopReason;
  if (input.systemPrompt) {
    const s = system.safeParse(input.systemPrompt).data;
    if (s) {
      data.mode = s.mode;
      data.blocks = s.content.map((b) => b.text);
      data.delivery = "native";
    } else data.omitted = true;
  }
  if (input.prompt) {
    const p = blocks.safeParse(input.prompt).data;
    if (p) data.blocks = p.map((b) => b.text);
    else data.omitted = true;
  }
  if (input.update) {
    const u = update.safeParse(input.update).data;
    if (!u) return { omitted: true };
    if (["agent_message_chunk", "user_message_chunk"].includes(u.sessionUpdate)) {
      const content = blocks.element.safeParse(u.content).data;
      if (!content) return { omitted: true };
      data.kind = u.sessionUpdate;
      if (u.messageId) data.messageId = u.messageId;
      data.text = content.text;
      if (
        !blocks.element.strict().safeParse(u.content).success ||
        !update.strict().safeParse(input.update).success
      )
        data.omitted = true;
    } else if (!["tool_call", "tool_call_update"].includes(u.sessionUpdate))
      return { omitted: true };
  }
  if (input.toolCall || (input.update && !data.kind)) {
    const t = tool.safeParse(input.toolCall ?? input.update).data;
    if (!t) return { omitted: true };
    data.toolCallId = t.toolCallId;
    if (t.title) data.title = t.title;
    if (t.kind) data.kind = t.kind;
    if (t.status) data.status = t.status;
    data.omitted = true;
  }
  if (input.options) data.options = options.safeParse(input.options).data;
  if (input.outcome) {
    if (input.outcome === "injected" || input.outcome === "promptRequired")
      data.outcome = input.outcome;
    else {
      const d = decision.safeParse(input.outcome).data;
      if (d) {
        data.outcome = d.outcome;
        data.optionId = d.optionId;
      } else data.omitted = true;
    }
  }
  return filter.data(data);
}

const projectedBody = debugBody.strip().extend({
  messages: z.array(debugBody.shape.messages.element.strip()).max(4096),
});
export function debugRequest(body: unknown, filter: DebugFilter): DebugData {
  const route = { method: "POST", route: "/chat/completions" } as const;
  if (typeof body === "string" && body.length <= 524288) {
    try {
      const raw: unknown = JSON.parse(body);
      const projected = projectedBody.safeParse(raw);
      if (projected.success)
        return filter.data({
          ...route,
          body: projected.data,
          ...(!debugBody.safeParse(raw).success && { omitted: true }),
        });
    } catch {
      /* Keep the attempt visible even if the body cannot be disclosed. */
    }
  }
  return { ...route, omitted: true };
}

const chunk = z.object({
  choices: z
    .array(
      z.object({
        delta: z.object({ content: z.string().nullish() }).optional(),
        finish_reason: z.string().nullish(),
        index: z.literal(0).optional(),
      }),
    )
    .max(1),
  usage: debugData.shape.usage.unwrap().strip().nullish(),
});
export function debugDelta(raw: unknown, filter: DebugFilter): DebugData {
  const parsed = chunk.safeParse(raw);
  if (!parsed.success) return { omitted: true };
  const { choices, usage } = parsed.data,
    first = choices[0];
  const data: DebugData = {};
  if (first?.delta?.content) data.delta = first.delta.content;
  if (first?.finish_reason) data.finish = first.finish_reason;
  if (usage) data.usage = usage;
  if (JSON.stringify(raw) !== JSON.stringify(parsed.data)) data.omitted = true;
  return filter.data(data);
}
