import { z } from "zod";
import { runtimeId, runtimeProtocol } from "./runtimes";
import { supportsAssistants, instructions, piId, piSettings } from "./assistants";

export const sessionsProtocol = "agent-gateway.v1.sessions";
export const steeringProtocol = "agent-gateway.v1.sessions.steering";
export const supportsSteering = (protocol: string) =>
  protocol === steeringProtocol || supportsAssistants(protocol);
export const supportsSessions = (protocol: string) =>
  supportsSteering(protocol) || protocol === sessionsProtocol;
export const supportsRuntimes = (protocol: string) =>
  supportsSessions(protocol) || protocol === runtimeProtocol;
export const sessionLimits = {
  frame: 256 * 1024,
  buffer: 4 * 1024 * 1024,
  output: 16 * 1024 * 1024,
  recovery: 60_000,
  setup: 90_000,
  choice: 300_000,
  turn: 1_800_000,
  cancel: 5000,
  idle: 900_000,
  processes: 4,
};
export const promptText = z
  .string()
  .max(16384)
  .regex(/^(?![\s\S]*\0)(?=[\s\S]*[^\s\p{Cc}])/u);
const uuid = z.uuidv4();
const positive = z.int().positive();
const opaque = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[^\0]+$/);
const identity = z.strictObject({ daemonId: uuid, generation: positive });
export const instance = identity.extend({ instanceId: uuid });
export const owner = instance.extend({
  conversationId: uuid,
  environmentRevision: positive,
  turnId: uuid,
});
export type Instance = z.infer<typeof instance>;
export type Owner = z.infer<typeof owner>;
export function sameInstance(a: Instance, b: Instance) {
  return (
    a.daemonId === b.daemonId && a.generation === b.generation && a.instanceId === b.instanceId
  );
}
export function sameOwner(a: Owner, b: Owner) {
  return (
    sameInstance(a, b) &&
    a.conversationId === b.conversationId &&
    a.turnId === b.turnId &&
    a.environmentRevision === b.environmentRevision
  );
}
export const sessionBinding = z.strictObject({ bindingId: uuid, sessionId: opaque });
const binding = sessionBinding;
export type SessionBinding = z.infer<typeof binding>;
export const hostPath = z
  .string()
  .regex(/^\/[^\p{Cc}]*$/u)
  .max(16384)
  .describe("Absolute POSIX path on the daemon host. Gateway checks syntax only.");
export const workspace = z.union([z.literal("scratch"), hostPath]);
export const startTurn = z.strictObject({
  owner,
  runtimeId,
  workspace: hostPath,
  text: promptText,
  session: binding.nullable(),
  deadline: positive,
});
const instructedTurn = startTurn.extend({ workspace, instructions: instructions.optional() });
export type StartTurn = z.infer<typeof instructedTurn> & { catalogId?: string };
const assistantTurn = z.union([
  instructedTurn,
  instructedTurn.extend({ runtimeId: z.literal(piId), pi: piSettings }),
]);
export const stopReason = z.enum([
  "end_turn",
  "max_tokens",
  "max_turn_requests",
  "refusal",
  "cancelled",
]);
export const executionError = z.enum([
  "invalid_config",
  "unsupported_instruction_mode",
  "runtime_not_found",
  "workspace_unavailable",
  "launch_failed",
  "protocol_error",
  "auth_required",
  "incompatible_version",
  "output_limit",
  "busy",
  "timeout",
  "agent_error",
  "daemon_unavailable",
  "context_expired",
  "binding_changed",
]);
export type ExecutionError = z.infer<typeof executionError>;
const description = z
  .string()
  .min(1)
  .max(16384)
  .regex(/[^\s\p{Cc}\p{Cf}]/u);
export const tool = z.strictObject({
  toolCallId: opaque,
  title: description.optional(),
  kind: z
    .enum([
      "read",
      "edit",
      "delete",
      "move",
      "search",
      "execute",
      "think",
      "fetch",
      "switch_mode",
      "other",
    ])
    .optional(),
  status: z.enum(["pending", "in_progress", "completed", "failed"]).optional(),
  command: description.optional(),
  paths: z.array(description).max(32).optional(),
});
export const permission = z.strictObject({
  permissionId: uuid,
  expiresAt: positive,
  tool: tool.extend({ title: description }),
  options: z
    .array(
      z.strictObject({
        optionId: opaque,
        name: description,
        kind: z.enum(["allow_once", "allow_always", "reject_once", "reject_always"]),
      }),
    )
    .min(1)
    .max(32),
});
export type Permission = z.infer<typeof permission>;
export const progress = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ready"), session: binding }),
  z.strictObject({ kind: z.literal("lost"), bindingId: uuid }),
  z.strictObject({
    kind: z.literal("text"),
    messageId: opaque.optional(),
    text: z.string().min(1).max(32768),
  }),
  z.strictObject({ kind: z.literal("tool"), tool }),
  z.strictObject({ kind: z.literal("permission"), permission }),
  z.strictObject({ kind: z.literal("resolved"), permissionId: uuid }),
  z.strictObject({ kind: z.literal("stopped"), reason: stopReason }),
  z.strictObject({ kind: z.literal("failed"), code: executionError }),
  z.strictObject({ kind: z.literal("unknown") }),
]);
const steerResult = z.strictObject({
  kind: z.literal("steered"),
  inputId: uuid,
  outcome: z.enum(["injected", "promptRequired", "unknown"]),
});
const extendedProgress = z.union([
  progress,
  steerResult,
  z.strictObject({ kind: z.literal("ready"), session: binding, steering: z.boolean() }),
]);
export type Progress = z.infer<typeof extendedProgress>;
const rpc = { jsonrpc: z.literal("2.0") };
const id = z.string().regex(/^s:/).max(64);
const request = { ...rpc, id };
const scoped = z.strictObject({ owner });
const checkpoint = scoped.extend({ sequence: z.int().nonnegative() });
export const sessionCommand = z.discriminatedUnion("method", [
  z.strictObject({ ...rpc, method: z.literal("sessions.hello"), params: identity }),
  z.strictObject({ ...request, method: z.literal("sessions.start"), params: startTurn }),
  z.strictObject({
    ...request,
    method: z.literal("sessions.continue"),
    params: scoped.extend({ bindingId: uuid }),
  }),
  z.strictObject({ ...request, method: z.literal("sessions.cancel"), params: scoped }),
  z.strictObject({
    ...request,
    method: z.literal("sessions.decide"),
    params: scoped.extend({ permissionId: uuid, optionId: opaque }),
  }),
  z.strictObject({ ...request, method: z.literal("sessions.reconcile"), params: checkpoint }),
  z.strictObject({ ...rpc, method: z.literal("sessions.ack"), params: checkpoint }),
  z.strictObject({
    ...rpc,
    method: z.literal("sessions.prompt"),
    params: checkpoint.extend({ sequence: positive, session: binding }),
  }),
]);
export const eventParams = scoped.extend({ sequence: positive, event: progress });
export const sessionReply = z.union([
  z.strictObject({ ...rpc, method: z.literal("sessions.instance"), params: instance }),
  z.strictObject({ ...rpc, method: z.literal("sessions.progress"), params: eventParams }),
  z.strictObject({
    ...request,
    result: scoped.extend({ status: z.enum(["accepted", "rejected", "missing", "known"]) }),
  }),
]);
export const steer = scoped.extend({
  session: binding,
  inputId: uuid,
  text: promptText,
  deadline: positive,
});
export type Steer = z.infer<typeof steer>;
export const steeringCommand = z.discriminatedUnion("method", [
  ...sessionCommand.options,
  z.strictObject({ ...request, method: z.literal("sessions.steer"), params: steer }),
]);
const extendedParams = eventParams.extend({ event: extendedProgress });
export const steeringReply = z.union([
  sessionReply,
  z.strictObject({ ...rpc, method: z.literal("sessions.progress"), params: extendedParams }),
]);
export const assistantsCommand = z.union([
  steeringCommand,
  z.strictObject({ ...request, method: z.literal("sessions.start"), params: assistantTurn }),
  z.strictObject({
    ...request,
    method: z.literal("sessions.continue"),
    params: scoped.extend({ bindingId: uuid, runtimeId: z.literal(piId), pi: piSettings }),
  }),
]);
const catalog = { catalogId: uuid };
export const mcpCommand = z.union([
  assistantsCommand,
  z.strictObject({
    ...request,
    method: z.literal("sessions.start"),
    params: z.union([
      instructedTurn.extend(catalog),
      instructedTurn.extend({ ...catalog, runtimeId: z.literal(piId), pi: piSettings }),
    ]),
  }),
  z.strictObject({
    ...request,
    method: z.literal("sessions.continue"),
    params: z.union([
      scoped.extend({ bindingId: uuid, ...catalog }),
      scoped.extend({ bindingId: uuid, ...catalog, runtimeId: z.literal(piId), pi: piSettings }),
    ]),
  }),
]);
export type SessionCommand = z.infer<typeof mcpCommand>;
export type SessionReply = z.infer<typeof steeringReply>;
export type TurnEvent = z.infer<typeof extendedParams>;
export function sessionFrame<T>(schema: z.ZodType<T>, raw: string): T {
  if (new TextEncoder().encode(raw).length > sessionLimits.frame)
    throw Error("Session frame too large");
  return schema.parse(JSON.parse(raw));
}
