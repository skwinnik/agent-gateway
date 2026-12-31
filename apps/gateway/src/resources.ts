import {
  daemonId,
  runtimeId,
  tool,
  permission,
  stopReason,
  executionError,
  promptText,
} from "@agent-gateway/protocol";
import { z } from "zod";
import { name } from "./contract";

export const historyFailures = {
  turn_not_found: [404, "No turn in this conversation has that ID."],
  permission_not_found: [404, "No permission on this turn has that ID."],
  request_conflict: [409, "That request ID was used with different text."],
  turn_in_progress: [409, "Wait for the current turn to finish."],
  queue_pending: [409, "Resume or clear the pending messages first."],
  turn_conflict: [409, "The turn no longer accepts this action."],
  permission_conflict: [409, "This choice is no longer pending."],
  invalid_request: [400, "Check the ID, query and JSON fields."],
  agent_not_found: [404, "No agent has that ID."],
  agent_changed: [409, "The agent changed. Refresh and review your edit."],
  agent_unavailable: [409, "Repair this agent's environment before starting a chat."],
  conversation_not_found: [404, "No conversation has that ID."],
  conversation_read_only: [409, "This conversation is read-only. Start a new chat."],
  source_read_only: [409, "Only Web chats accept messages here."],
} as const;

export const resourceId = z.uuidv4();
export const workspace = z
  .string()
  .regex(/^\/[^\p{Cc}]*$/u)
  .describe("Absolute POSIX path on the daemon host. The gateway checks syntax only.");
const binding = z.strictObject({ daemonId, runtimeId, workspace });
const createAgent = binding.extend({ name });
const editAgent = z.union([z.strictObject({ name }), binding.extend({ name: name.optional() })]);
const loss = z.enum(["daemon_deleted", "runtime_deleted"]);
const agent = createAgent.extend({
  agentId: resourceId,
  environmentRevision: z.int().positive(),
  available: z.boolean(),
  unavailableReason: loss.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  chatCount: z.int().nonnegative().describe("All conversations including archived history."),
  writableChatCount: z.int().nonnegative().describe("Web chats that would lose write access."),
});

export type Binding = z.infer<typeof binding>;
export type AgentInput = z.infer<typeof createAgent>;
export type AgentEdit = z.infer<typeof editAgent>;
export type Agent = z.infer<typeof agent>;

export function changedBinding(a: Binding, b: Binding) {
  return a.daemonId !== b.daemonId || a.runtimeId !== b.runtimeId || a.workspace !== b.workspace;
}

const message = z.strictObject({
  messageId: resourceId,
  role: z.enum(["user", "assistant"]),
  text: z.string(),
  simulated: z.boolean(),
  createdAt: z.iso.datetime(),
});
const status = z.enum(["active", "read-only"]);
export const filters = z.strictObject({
  archived: z.enum(["true", "false"]).optional(),
  agentId: resourceId.optional(),
  status: status.optional(),
  q: z.string().optional(),
});
const summary = z.strictObject({
  conversationId: resourceId,
  agentId: resourceId,
  agentName: name,
  title: z.string().nullable(),
  source: z.string().min(1),
  status,
  archivedAt: z.iso.datetime().nullable(),
  lastActivityAt: z.iso.datetime(),
  preview: z.string().nullable(),
  canSend: z.boolean(),
});
export const conversation = summary.extend({
  createdAt: z.iso.datetime(),
  agentDeleted: z.boolean(),
  agentAvailable: z.boolean(),
  snapshot: binding.extend({ daemonName: name, environmentRevision: z.int().positive() }),
  messageCount: z.int().nonnegative(),
  readOnlyReason: loss.or(z.enum(["environment_changed", "agent_deleted"])).nullable(),
  messages: z.array(message),
});
export const turnInput = z.strictObject({ requestId: resourceId, text: promptText });
export type QueuedMessage = z.infer<typeof turnInput>;
export const turn = z.strictObject({
  conversationId: resourceId,
  turnId: resourceId,
  requestId: resourceId,
  userMessageId: resourceId,
  state: z.enum([
    "preparing",
    "awaiting_context",
    "running",
    "awaiting_permission",
    "cancelling",
    "stopped",
    "failed",
    "cancelled_before_send",
    "outcome_unknown",
  ]),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  messageIds: z.array(resourceId),
  tools: z.array(tool.extend({ position: z.int().nonnegative() })),
  permissions: z.array(permission),
  freshContext: z.boolean(),
  promptAuthorized: z.boolean(),
  reconnecting: z.boolean(),
  choiceBy: z.int().nullable(),
  stopReason: stopReason.nullable(),
  failure: executionError.nullable(),
});
export type Turn = z.infer<typeof turn>;
const metadata = z.union([
  z.strictObject({ title: name, archived: z.boolean().optional() }),
  z.strictObject({ archived: z.boolean() }),
]);
export type Metadata = z.infer<typeof metadata>;
export type Message = z.infer<typeof message>;
export type Conversation = z.infer<typeof conversation>;
export type Summary = z.infer<typeof summary>;
export type Filters = Omit<z.infer<typeof filters>, "archived"> & { archived?: boolean };
const conversations = "/api/v1/conversations";
const byChat = conversations + "/{conversationId}";
const byTurn = byChat + "/turns/{turnId}";
const turnList = z.strictObject({
  queue: z.array(turnInput).optional(),
  turns: z.array(turn),
  availability: z.enum(["available", "daemon_unavailable", "unsupported_daemon"]),
});
export const snapshot = turnList.extend({
  conversationId: resourceId,
  conversation,
  cursor: z.int().nonnegative(),
});
export const turnChange = snapshot.extend({ turnId: resourceId });
export type Snapshot = z.infer<typeof snapshot>;
const agents = "/api/v1/agents";
const byAgent = agents + "/{agentId}";
const exampleId = "ea447384-1458-43b1-8c8a-6642f5ab770c";
const exampleBinding = { daemonId: exampleId, runtimeId: "work", workspace: "/srv/app" };
export const resources = {
  enqueueMessage: {
    method: "POST",
    path: byChat + "/queue",
    status: 204,
    summary: "Queue a message for the next successful turn completion",
    input: turnInput,
    maxBytes: 65536,
    example: { requestId: exampleId, text: "Check the tests next" },
    result: z.void(),
  },
  removeQueuedMessage: {
    method: "DELETE",
    path: byChat + "/queue/{requestId}",
    status: 204,
    summary: "Remove a waiting message without cancelling an active turn",
    result: z.void(),
  },
  resumeQueue: {
    method: "POST",
    path: byChat + "/queue/{requestId}/resume",
    status: 202,
    summary: "Resume a paused queue if the selected message is still first",
    result: turn,
  },
  submitTurn: {
    method: "POST",
    path: byChat + "/turns",
    status: 202,
    summary: "Save one live Web turn and dispatch it to the original host",
    input: turnInput,
    maxBytes: 65536,
    example: { requestId: exampleId, text: "Review the build" },
    result: turn,
  },
  listTurns: {
    method: "GET",
    path: byChat + "/turns",
    status: 200,
    summary: "Read turns in submission order and host availability",
    result: turnList,
  },
  getTurn: {
    method: "GET",
    path: byTurn,
    status: 200,
    summary: "Read one turn in its conversation",
    result: turn,
  },
  continueTurn: {
    method: "POST",
    path: byTurn + "/continue",
    status: 202,
    summary: "Confirm fresh context for the pending message only",
    input: z.strictObject({ freshContext: z.literal(true) }),
    example: { freshContext: true },
    result: turn,
  },
  decidePermission: {
    method: "POST",
    path: byTurn + "/permissions/{permissionId}",
    status: 202,
    summary: "Claim one pending permission with an offered option ID",
    maxBytes: 65536,
    input: z.strictObject({ optionId: permission.shape.options.element.shape.optionId }),
    example: { optionId: "reject_once" },
    result: turn,
  },
  cancelTurn: {
    method: "POST",
    path: byTurn + "/cancel",
    status: 202,
    summary: "Stop an outstanding turn and cancel pending choices",
    result: turn,
  },
  conversationEvents: {
    method: "GET",
    path: byChat + "/events",
    status: 200,
    summary: "Follow committed changes in one conversation",
    result: snapshot,
  },
  sendMessage: {
    method: "POST",
    path: byChat + "/messages",
    status: 201,
    summary: "Save a Web message and simulated reply together",
    maxBytes: 65536,
    input: z.strictObject({
      text: promptText.describe("Nonblank text, including line breaks, without null characters."),
    }),
    example: { text: "Hello!" },
    result: z.strictObject({
      messages: z.tuple([
        message.extend({ role: z.literal("user"), simulated: z.literal(false) }),
        message.extend({ role: z.literal("assistant"), simulated: z.literal(true) }),
      ]),
    }),
  },
  listConversations: {
    method: "GET",
    path: conversations,
    status: 200,
    summary: "List recent chats, excluding archived chats by default",
    result: z.strictObject({ conversations: z.array(summary) }),
  },
  createConversation: {
    method: "POST",
    path: conversations,
    status: 201,
    summary: "Start an independent Web chat",
    input: z.strictObject({ agentId: resourceId }),
    example: { agentId: exampleId },
    result: conversation,
  },
  getConversation: {
    method: "GET",
    path: byChat,
    status: 200,
    summary: "Read full history and the original environment",
    result: conversation,
  },
  updateConversation: {
    method: "PATCH",
    path: byChat,
    status: 200,
    summary: "Rename, archive or restore a chat without changing permissions",
    input: metadata,
    example: { title: "Review", archived: true },
    result: conversation,
  },
  listAgents: {
    method: "GET",
    path: agents,
    status: 200,
    summary: "List agents and chat counts",
    result: z.strictObject({ agents: z.array(agent) }),
  },
  getAgent: {
    method: "GET",
    path: byAgent,
    status: 200,
    summary: "Inspect an agent",
    result: agent,
  },
  createAgent: {
    method: "POST",
    path: agents,
    status: 201,
    summary: "Create an agent from a configured runtime",
    input: createAgent,
    example: { name: "Developer", ...exampleBinding },
    result: agent,
  },
  editAgent: {
    method: "PATCH",
    path: byAgent,
    status: 200,
    summary: "Rename or rebind an agent. Changing the environment permanently locks prior chats.",
    input: editAgent,
    example: exampleBinding,
    result: agent,
  },
  deleteAgent: {
    method: "DELETE",
    path: byAgent,
    status: 204,
    summary: "Delete an agent and retain read-only history",
    result: z.void(),
  },
} as const;
