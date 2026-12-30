import { z } from "zod";

export const agentId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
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

export const agentFailures = {
  invalid_request: [400, "Check the request fields, agent ID and revision."],
  too_large: [400, "Agent request or response exceeds the size limit."],
  agent_not_found: [404, "No agent has that ID. Refresh the list."],
  duplicate_id: [409, "That ID exists. Select Replace or choose another ID."],
  stale_revision: [409, "Agent settings changed. Refresh and review again."],
  selection_changed: [409, "The selected source changed. Refresh and review again."],
  invalid_config: [
    422,
    "Check agents.json for invalid entries, duplicate keys, links, ownership and owner-only permissions.",
  ],
  write_failed: [422, "Could not save agents.json. Check storage and permissions."],
  launch_failed: [422, "Cannot start this command. Check its path, interpreter and permissions."],
  unsupported_distribution: [
    422,
    "This distribution is unavailable. Check the host tools or platform.",
  ],
  invalid_asset: [422, "Unsafe or invalid binary, archive or checksum. Check the release."],
  protocol_error: [422, "Invalid ACP response. Check the adapter and its arguments."],
  incompatible_version: [422, "The agent did not negotiate ACP v1."],
  auth_required: [422, "Configure provider access in the agent's execution environment."],
  output_limit: [422, "The agent exceeded the output limit."],
  registry_unavailable: [502, "Could not read the ACP Registry. Try again or use a local command."],
  download_failed: [502, "Could not download the binary. Check the source and connection."],
  daemon_unavailable: [503, "The daemon is unavailable. Wait for it to come online."],
  unsupported_daemon: [503, "Upgrade the daemon and gateway to manage agents."],
  busy: [503, "The daemon is busy or too old. Retry or upgrade the daemon."],
  cancelled: [503, "Operation cancelled."],
  outcome_unknown: [
    504,
    "Reply lost. The operation may have completed. Refresh before trying again.",
  ],
  timeout: [504, "The agent operation timed out. Check the installation and network."],
} as const;
export type AgentCode = keyof typeof agentFailures;
export class AgentError extends Error {
  readonly code: AgentCode;
  constructor(code: AgentCode) {
    super(agentFailures[code][1]);
    this.code = code;
  }
}
export const agentProtocol = "agent-gateway.v1.agents";
export const maxAgentMessage = 1024 * 1024;
export const maxAgentBody = 32 * 1024;
export const maxAgentCalls = 8;
export const hostDeadline = 90_000;
export const gatewayDeadline = hostDeadline + 10_000;
export const revision = z.string().regex(/^[0-9a-f]{64}$/);
const absolute = command.regex(/^\//);
const detected = z.strictObject({ id: agentId, fingerprint: revision });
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
export const lastCheck = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("passed") }),
  z.strictObject({ status: z.literal("failed"), code: checkFailure }),
]);
export type LastCheck = z.infer<typeof lastCheck>;
const summary = z.strictObject({
  agentId,
  command,
  source: source.optional(),
  lastCheck: lastCheck.optional(),
});
const list = z.strictObject({ revision, agents: z.array(summary) });
const discovery = z.strictObject({
  candidates: z.array(detected.extend({ command: absolute, args: z.array(label) })),
  hints: z.array(z.strictObject({ base: agentId, registryId: label })),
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
const removed = z.strictObject({ agentId, revision });
const checked = removed.extend({
  check: z.strictObject({
    protocolVersion: z.literal(1),
    name: label.optional(),
    version: label.optional(),
    capabilities: z.array(z.enum(["loadSession", "image", "audio", "embeddedContext"])),
  }),
});
export type Check = z.infer<typeof checked>["check"];
export type AgentList = z.infer<typeof list>;
export type Discovery = z.infer<typeof discovery>;
export type RegistryChoice = z.infer<typeof choices>["choices"][number];
const envelope = { jsonrpc: z.literal("2.0"), id: z.uuidv4() };
const save = removed.extend({ selection });
const empty = z.strictObject({});
export const agentRequest = z.discriminatedUnion("method", [
  z.strictObject({ ...envelope, method: z.literal("agents.list"), params: empty }),
  z.strictObject({ ...envelope, method: z.literal("agents.discover"), params: empty }),
  z.strictObject({ ...envelope, method: z.literal("agents.registry"), params: empty }),
  z.strictObject({ ...envelope, method: z.literal("agents.add"), params: save }),
  z.strictObject({ ...envelope, method: z.literal("agents.replace"), params: save }),
  z.strictObject({
    ...envelope,
    method: z.literal("agents.check"),
    params: z.strictObject({ agentId }),
  }),
  z.strictObject({ ...envelope, method: z.literal("agents.remove"), params: removed }),
]);
export const agentResults = {
  "agents.list": list,
  "agents.discover": discovery,
  "agents.registry": choices,
  "agents.add": checked,
  "agents.replace": checked,
  "agents.check": checked,
  "agents.remove": removed,
};
export type AgentRequest = z.infer<typeof agentRequest>;
export type AgentMethod = AgentRequest["method"];
export type AgentResult<M extends AgentMethod = AgentMethod> = z.infer<(typeof agentResults)[M]>;
export type AgentParams<M extends AgentMethod> = Extract<AgentRequest, { method: M }>["params"];
export type AgentCall = <M extends AgentMethod>(
  method: M,
  params: AgentParams<M>,
) => Promise<AgentResult<M>>;

export const agentCode = z.enum(Object.keys(agentFailures) as AgentCode[]);
export const agentReply = z.union([
  z.strictObject({ ...envelope, result: z.union([list, discovery, choices, checked, removed]) }),
  z.strictObject({
    ...envelope,
    error: z.strictObject({ code: z.literal(-32010), message: label, data: agentCode }),
  }),
]);

export function parseAgentRequest(text: string) {
  if (new TextEncoder().encode(text).length > maxAgentBody + 1024)
    throw new AgentError("too_large");
  try {
    return agentRequest.parse(JSON.parse(text));
  } catch {
    throw new AgentError("invalid_request");
  }
}

export function failureReply(id: string, problem: unknown) {
  const code = problem instanceof AgentError ? problem.code : "invalid_request";
  return JSON.stringify({
    jsonrpc: "2.0",
    id,
    error: { code: -32010, message: agentFailures[code][1], data: code },
  });
}

export function encodeReply(request: AgentRequest, result: AgentResult) {
  const value = agentResults[request.method].parse(result);
  const message = JSON.stringify({ jsonrpc: "2.0", id: request.id, result: value });
  if (new TextEncoder().encode(message).length > maxAgentMessage) throw new AgentError("too_large");
  return message;
}

export function readReply<M extends AgentMethod>(method: M, value: unknown): AgentResult<M> {
  const reply = agentReply.safeParse(value);
  if (!reply.success) throw new AgentError("outcome_unknown");
  if ("error" in reply.data) throw new AgentError(reply.data.error.data);
  const result = agentResults[method].safeParse(reply.data.result);
  if (!result.success) throw new AgentError("outcome_unknown");
  return result.data as AgentResult<M>;
}
