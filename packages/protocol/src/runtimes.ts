import { z } from "zod";
import { instructionModes, piId } from "./assistants";

export const runtimeId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
export const effectiveRuntimeId = z.union([runtimeId, z.literal(piId)]);
const literal = z
  .string()
  .max(8192)
  .regex(/^[^\0]*$/);
export const settings = {
  args: z.array(literal).max(128).optional(),
  env: z.record(z.string().regex(/^(?!__proto__$)[A-Za-z_][A-Za-z0-9_]*$/), literal).optional(),
};
const label = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const command = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^(?=\S|.*\S)(?:\/.*|[^/\\]+)$/)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const distribution = z.enum(["npx", "uvx", "binary"]);
const source = z.strictObject({ registryId: label, version: label, distribution });
export const launchDefinition = z.strictObject({ command, ...settings, source: source.optional() });
export type Definition = z.infer<typeof launchDefinition>;

export const runtimeFailures = {
  invalid_request: [400, "Check the request fields, runtime ID and revision."],
  too_large: [400, "Runtime request or response exceeds the size limit."],
  runtime_not_found: [404, "No runtime has that ID. Refresh the list."],
  duplicate_id: [409, "That ID exists. Select Replace or choose another ID."],
  runtime_read_only: [409, "Built-in Pi is read-only. Choose an editable runtime ID."],
  stale_revision: [409, "Runtime settings changed. Refresh and review again."],
  selection_changed: [409, "The selected source changed. Refresh and review again."],
  invalid_config: [
    422,
    "Check runtimes.json for invalid entries, duplicate keys, links, ownership and owner-only permissions.",
  ],
  write_failed: [422, "Could not save runtimes.json. Check storage and permissions."],
  launch_failed: [422, "Cannot start this command. Check its path, interpreter and permissions."],
  unsupported_distribution: [
    422,
    "This distribution is unavailable. Check the host tools or platform.",
  ],
  invalid_asset: [422, "Unsafe or invalid binary, archive or checksum. Check the release."],
  protocol_error: [422, "Invalid ACP response. Check the adapter and its arguments."],
  incompatible_version: [422, "The ACP program did not negotiate ACP v1."],
  auth_required: [422, "Configure provider access in the daemon account."],
  output_limit: [422, "The ACP program exceeded the output limit."],
  registry_unavailable: [502, "Could not read the ACP Registry. Try again or use a local command."],
  download_failed: [502, "Could not download the binary. Check the source and connection."],
  daemon_unavailable: [503, "The daemon is unavailable. Wait for it to come online."],
  unsupported_daemon: [503, "Upgrade the daemon and gateway to manage runtimes."],
  busy: [503, "The daemon is busy or too old. Retry or upgrade the daemon."],
  cancelled: [503, "Operation cancelled."],
  outcome_unknown: [
    504,
    "Reply lost. The operation may have completed. Refresh before trying again.",
  ],
  timeout: [504, "The runtime operation timed out. Check the installation and network."],
} as const;
export type RuntimeCode = keyof typeof runtimeFailures;
export class RuntimeError extends Error {
  readonly code: RuntimeCode;
  constructor(code: RuntimeCode) {
    super(runtimeFailures[code][1]);
    this.code = code;
  }
}
export const runtimeProtocol = "agent-gateway.v1.runtimes";
export const maxRuntimeMessage = 1024 * 1024;
export const maxRuntimeBody = 32 * 1024;
export const maxRuntimeCalls = 8;
export const hostDeadline = 90_000;
export const gatewayDeadline = hostDeadline + 10_000;
export const revision = z.string().regex(/^[0-9a-f]{64}$/);
const absolute = command.regex(/^\//);
const detected = z.strictObject({ id: runtimeId, fingerprint: revision });
const selected = source.extend({ fingerprint: revision });
export const selection = z.discriminatedUnion("kind", [
  detected.extend({ kind: z.literal("detected") }),
  selected.extend({ kind: z.literal("registry") }),
  z.strictObject({ kind: z.literal("custom"), command, ...settings }),
]);
export type Selection = z.infer<typeof selection>;
export const checkFailure = z.enum([
  "launch_failed",
  "protocol_error",
  "incompatible_version",
  "auth_required",
  "output_limit",
  "timeout",
]);
const passed = z.strictObject({ status: z.literal("passed") });
const failed = z.strictObject({ status: z.literal("failed"), code: checkFailure });
const legacyCheck = z.discriminatedUnion("status", [passed, failed]);
export const lastCheck = z.discriminatedUnion("status", [
  passed.extend({ instructionModes: instructionModes.optional() }),
  failed,
]);
export type LastCheck = z.infer<typeof lastCheck>;
const summary = z.strictObject({
  runtimeId,
  command,
  source: source.optional(),
  lastCheck: legacyCheck.optional(),
});
const list = z.strictObject({ revision, runtimes: z.array(summary) });
const checkedState = { lastCheck: lastCheck.optional() };
const piSummary = z.strictObject({
  runtimeId: z.literal(piId),
  builtin: z.literal(true),
  workspaceRoot: absolute,
  ...checkedState,
});
const effectiveList = list.extend({
  runtimes: z.array(z.union([summary.extend(checkedState), piSummary])),
});
const discovery = z.strictObject({
  candidates: z.array(detected.extend({ command: absolute, args: z.array(label) })),
  hints: z.array(z.strictObject({ base: runtimeId, registryId: label })),
});
const choices = z.strictObject({
  choices: z.array(
    selected.extend({
      name: label,
      reference: z
        .string()
        .min(1)
        .max(4096)
        .regex(/^[^\p{Cc}\p{Cf}]+$/u),
      reason: label.optional(),
      target: label.optional(),
      sha256: z
        .string()
        .regex(/^[a-f0-9]{64}$/i)
        .optional(),
    }),
  ),
});
const removed = z.strictObject({ runtimeId, revision });
const checked = removed.extend({
  check: z.strictObject({
    protocolVersion: z.literal(1),
    name: label.optional(),
    version: label.optional(),
    capabilities: z.array(z.enum(["loadSession", "image", "audio", "embeddedContext"])),
  }),
});
const effectiveCheck = checked.extend({
  check: checked.shape.check.extend({ instructionModes: instructionModes.optional() }),
});
export type Check = z.infer<typeof effectiveCheck>["check"];
export type RuntimeList = z.infer<typeof effectiveList>;
export type Discovery = z.infer<typeof discovery>;
export type RegistryChoice = z.infer<typeof choices>["choices"][number];
const envelope = { jsonrpc: z.literal("2.0"), id: z.uuidv4() };
const save = removed.extend({ selection });
const empty = z.strictObject({});
export const runtimeRequest = z.discriminatedUnion("method", [
  z.strictObject({ ...envelope, method: z.literal("runtimes.list"), params: empty }),
  z.strictObject({ ...envelope, method: z.literal("runtimes.discover"), params: empty }),
  z.strictObject({ ...envelope, method: z.literal("runtimes.registry"), params: empty }),
  z.strictObject({ ...envelope, method: z.literal("runtimes.add"), params: save }),
  z.strictObject({ ...envelope, method: z.literal("runtimes.replace"), params: save }),
  z.strictObject({
    ...envelope,
    method: z.literal("runtimes.check"),
    params: z.strictObject({ runtimeId }),
  }),
  z.strictObject({ ...envelope, method: z.literal("runtimes.remove"), params: removed }),
]);
export const assistantsRuntimeRequest = z.union([
  runtimeRequest,
  z.strictObject({
    ...envelope,
    method: z.literal("runtimes.check"),
    params: z.strictObject({ runtimeId: z.literal(piId) }),
  }),
]);
export const runtimeResults = {
  "runtimes.list": list,
  "runtimes.discover": discovery,
  "runtimes.registry": choices,
  "runtimes.add": checked,
  "runtimes.replace": checked,
  "runtimes.check": checked,
  "runtimes.remove": removed,
};
export const assistantsRuntimeResults = {
  ...runtimeResults,
  "runtimes.list": effectiveList,
  "runtimes.check": effectiveCheck.extend({ runtimeId: effectiveRuntimeId }),
  "runtimes.add": effectiveCheck,
  "runtimes.replace": effectiveCheck,
};
export type RuntimeRequest = z.infer<typeof runtimeRequest>;
export type RuntimeMethod = RuntimeRequest["method"];
export type RuntimeResult<M extends RuntimeMethod = RuntimeMethod> = z.infer<
  (typeof assistantsRuntimeResults)[M]
>;
export type RuntimeParams<M extends RuntimeMethod> = Extract<
  RuntimeRequest,
  { method: M }
>["params"];
export type RuntimeCall = <M extends RuntimeMethod>(
  method: M,
  params: RuntimeParams<M>,
) => Promise<RuntimeResult<M>>;

export const runtimeCode = z.enum(Object.keys(runtimeFailures) as RuntimeCode[]);
export const runtimeReply = z.union([
  z.strictObject({ ...envelope, result: z.union([list, discovery, choices, checked, removed]) }),
  z.strictObject({
    ...envelope,
    error: z.strictObject({ code: z.literal(-32010), message: label, data: runtimeCode }),
  }),
]);

export function parseRuntimeRequest(text: string, assistants = false) {
  if (new TextEncoder().encode(text).length > maxRuntimeBody + 1024)
    throw new RuntimeError("too_large");
  try {
    return (assistants ? assistantsRuntimeRequest : runtimeRequest).parse(JSON.parse(text));
  } catch {
    throw new RuntimeError("invalid_request");
  }
}

export function failureReply(id: string, problem: unknown) {
  const code = problem instanceof RuntimeError ? problem.code : "invalid_request";
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    error: { code: -32010, message: runtimeFailures[code][1], data: code },
  });
}

export function encodeReply(request: RuntimeRequest, result: RuntimeResult, assistants = false) {
  if (!assistants) {
    if ("runtimes" in result) {
      result = {
        ...result,
        runtimes: result.runtimes
          .filter((r) => !("builtin" in r))
          .map((r) => ({
            ...r,
            lastCheck:
              r.lastCheck?.status === "passed" ? { status: "passed" as const } : r.lastCheck,
          })),
      };
    } else if ("check" in result) {
      const { instructionModes: _modes, ...check } = result.check;
      result = { ...result, check };
    }
  }
  const value = (assistants ? assistantsRuntimeResults : runtimeResults)[request.method].parse(
    result,
  );
  const message = JSON.stringify({ jsonrpc: "2.0", id: request.id, result: value });
  if (new TextEncoder().encode(message).length > maxRuntimeMessage)
    throw new RuntimeError("too_large");
  return message;
}

const extendedReply = z.union([
  runtimeReply,
  z.strictObject({
    ...envelope,
    result: z.union([effectiveList, assistantsRuntimeResults["runtimes.check"]]),
  }),
]);
export function readReply<M extends RuntimeMethod>(
  method: M,
  value: unknown,
  assistants = false,
): RuntimeResult<M> {
  const reply = (assistants ? extendedReply : runtimeReply).safeParse(value);
  if (!reply.success) throw new RuntimeError("outcome_unknown");
  if ("error" in reply.data) throw new RuntimeError(reply.data.error.data);
  const result = (assistants ? assistantsRuntimeResults : runtimeResults)[method].safeParse(
    reply.data.result,
  );
  if (!result.success) throw new RuntimeError("outcome_unknown");
  return result.data as RuntimeResult<M>;
}
