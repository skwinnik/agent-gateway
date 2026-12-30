import { daemonId, runtimeId } from "@agent-gateway/protocol";
import { z } from "zod";
import { name } from "./contract";

export const historyFailures = {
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
const conversation = summary.extend({
  createdAt: z.iso.datetime(),
  agentDeleted: z.boolean(),
  agentAvailable: z.boolean(),
  snapshot: binding.extend({ daemonName: name, environmentRevision: z.int().positive() }),
  messageCount: z.int().nonnegative(),
  readOnlyReason: loss.or(z.enum(["environment_changed", "agent_deleted"])).nullable(),
  messages: z.array(message),
});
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
const agents = "/api/v1/agents";
const byAgent = agents + "/{agentId}";
const exampleId = "ea447384-1458-43b1-8c8a-6642f5ab770c";
const exampleBinding = { daemonId: exampleId, runtimeId: "work", workspace: "/srv/app" };
export const resources = {
  sendMessage: {
    method: "POST",
    path: byChat + "/messages",
    status: 201,
    summary: "Save a Web message and simulated reply together",
    maxBytes: 65536,
    input: z.strictObject({
      text: z
        .string()
        .max(16384)
        .regex(/^(?![\s\S]*\0)(?=[\s\S]*[^\s\p{Cc}])/u)
        .describe("Nonblank text, including line breaks, without null characters."),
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
