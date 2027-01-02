import { z } from "zod";
import { debugInstructions, debugRecord } from "@agent-gateway/protocol";

const base = { conversationId: z.uuidv4(), sequence: z.int().positive() };
const turnId = z.uuidv4();
export const debugReason = z.enum([
  "binding_closed",
  "daemon_unavailable",
  "unsupported_daemon",
  "busy",
]);
export type DebugReason = z.infer<typeof debugReason>;
export const debugEvent = z.discriminatedUnion("type", [
  z.strictObject({
    ...base,
    type: z.literal("status"),
    status: z.enum(["connecting", "live", "unavailable"]),
    reason: debugReason.optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("context"),
    at: z.int().nonnegative(),
    turnId: turnId.optional(),
    sample: z.enum(["attachment", "dispatch"]),
    agent: debugInstructions.nullable(),
    original: debugInstructions.nullable(),
    runtime: z.enum(["pi", "external"]),
    omitted: z.boolean().optional(),
  }),
  z.strictObject({ ...base, type: z.literal("exchange"), turnId, record: debugRecord }),
  z.strictObject({
    ...base,
    type: z.literal("gap"),
    turnId: turnId.optional(),
    reason: z.enum(["loss", "interrupted", "evicted"]),
  }),
]);
export type DebugEvent = z.infer<typeof debugEvent>;
type Payload<T> = T extends DebugEvent ? Omit<T, "conversationId" | "sequence"> : never;
export type DebugPayload = Payload<DebugEvent>;
