import { mcpFailures, mcpResources, mcpTool } from "./mcp/contract";
import {
  modelSelection,
  modelFailures,
  providerFailures,
  providerResources,
} from "./provider-contract";
import {
  daemonId,
  workspace,
  effectiveRuntimeId,
  instructions,
  piId,
  runtimeId,
  tool,
  permission,
  stopReason,
  executionError,
  promptText,
} from "@agent-gateway/protocol";
import { debugEvent } from "./debug-contract";
import { z } from "zod";
import { assignment, bot, connection, move, settings, groupId, numericId } from "./telegram/policy";
import { name } from "./contract";
import { directory, directoryEntry } from "./telegram/directory";

export const telegramFailures = {
  telegram_rotation_uncertain: [
    503,
    "Rotation unconfirmed. Refresh both revisions before deciding whether to revoke the current token again.",
  ],
  telegram_managed_request_conflict: [409, "A live request already uses this username."],
  telegram_managed_request_invalid: [
    409,
    "This request cannot be used. Check the identities or start again.",
  ],
  telegram_managed_request_not_found: [404, "No request with that ID belongs to this manager."],
  telegram_manager_unavailable: [409, "Check the manager's token and retry Bot Management Mode."],
  telegram_bot_not_found: [404, "No Telegram bot has that ID."],
  invalid_bot_token: [400, "Telegram rejected the token. Check it in BotFather."],
  telegram_unavailable: [503, "Cannot verify this bot. Check connectivity and retry."],
  telegram_key_unavailable: [503, "Restore the matching private telegram.key file."],
  telegram_bot_managed: [409, "Rotate this bot's token through its manager."],
  telegram_bot_exists: [409, "That Telegram bot is already registered."],
  telegram_identity_mismatch: [409, "Use a token for the same Telegram account."],
  telegram_connection_not_found: [404, "This agent is not connected to the bot."],
  telegram_connection_exists: [409, "This agent is already connected to the bot."],
  telegram_assignment_conflict: [409, "Another connection owns this location."],
  telegram_bot_changed: [409, "The bot changed. Reload and review your settings."],
  telegram_discovery_invalid: [409, "Detection expired or changed. Start detection again."],
} as const;
export const historyFailures = {
  ...mcpFailures,
  ...providerFailures,
  ...modelFailures,
  ...telegramFailures,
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
const binding = z.strictObject({ daemonId, runtimeId: effectiveRuntimeId, workspace });
const external = z.strictObject({ daemonId, runtimeId, workspace });
const builtin = z.strictObject({ daemonId, runtimeId: z.literal(piId), workspace, modelSelection });
const fields = { name, instructions: instructions.nullish() };
const creation = { ...fields, workspace: workspace.optional().meta({ default: "scratch" }) };
const createAgent = z.union([external.extend(creation), builtin.extend(creation)]);
const changes = { ...fields, name: name.optional() };
const editAgent = z.union([
  z
    .strictObject({ ...changes, modelSelection: modelSelection.optional() })
    .refine((value) => Object.keys(value).length > 0),
  external.extend(changes),
  builtin.extend(changes),
]);
const loss = z.enum(["daemon_deleted", "runtime_deleted"]);
const agent = binding.extend({
  name,
  instructions: instructions.optional(),
  modelSelection: modelSelection.optional(),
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
export const mcpPermission = permission.extend({
  origin: z.literal("mcp"),
  server: name,
  remoteTool: z.string().min(1),
  arguments: z.string().max(2048),
  options: z.tuple([
    z.strictObject({
      optionId: z.literal("allow_once"),
      kind: z.literal("allow_once"),
      name: z.literal("Allow once"),
    }),
    z.strictObject({
      optionId: z.literal("reject_once"),
      kind: z.literal("reject_once"),
      name: z.literal("Reject once"),
    }),
  ]),
});
export type McpPermission = z.infer<typeof mcpPermission>;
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
  permissions: z.array(z.union([permission, mcpPermission])),
  freshContext: z.boolean(),
  promptAuthorized: z.boolean(),
  reconnecting: z.boolean(),
  choiceBy: z.int().nullable(),
  stopReason: stopReason.nullable(),
  failure: executionError.nullable(),
});
const activity = turn.shape.tools.element.extend({
  mcp: z
    .strictObject({
      server: name,
      remoteTool: mcpTool.shape.name,
    })
    .optional()
    .describe("With include=mcp, the server and exact remote tool names recorded at invocation."),
});
const streamTurn = turn.extend({ tools: z.array(activity) });
export type Turn = z.infer<typeof streamTurn>;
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
export const eventQuery = z.strictObject({ include: z.literal("mcp").optional() });
export const mcpSnapshot = snapshot.extend({ turns: z.array(streamTurn) });
export const mcpTurnChange = mcpSnapshot.extend({ turnId: resourceId });
export type Snapshot = z.infer<typeof mcpSnapshot>;
const agents = "/api/v1/agents";
const byAgent = agents + "/{agentId}";
const exampleId = "ea447384-1458-43b1-8c8a-6642f5ab770c";
const exampleBinding = { daemonId: exampleId, runtimeId: "work", workspace: "/srv/app" };
const bots = "/api/v1/gateways/telegram/bots",
  byBot = bots + "/{botId}";
export const botAccount = bot
  .omit({ connections: true })
  .extend({ connectedAgentIds: z.array(resourceId) });
export const connectionRecord = connection.extend({
  botId: resourceId,
  revision: bot.shape.revision,
});
export const assignmentSummary = connectionRecord.pick({ botId: true, revision: true }).extend({
  assignments: z.array(assignment),
});
export type BotAccount = z.infer<typeof botAccount>;
export const botManagement = z.strictObject({
  botId: resourceId,
  revision: bot.shape.revision,
  managerMode: z.boolean(),
  status: z.enum(["off", "connecting", "ready", "error"]),
  diagnostic: z.string().nullable(),
  requestIds: z.array(resourceId),
  managedBy: z
    .strictObject({ managerBotId: resourceId, reportedUserId: numericId, userChanged: z.boolean() })
    .nullable(),
});
export type BotManagement = z.infer<typeof botManagement>;
export const startManaged = z.strictObject({
  revision: bot.shape.revision,
  name: z
    .string()
    .min(1)
    .refine((name) => !/\p{Cs}/u.test(name) && Array.from(name).length <= 64)
    .meta({ maxLength: 64 }),
  username: z.string().regex(/^[A-Za-z0-9_]{2,29}[Bb][Oo][Tt]$/),
});
export const managedRequest = startManaged.extend({
  requestId: resourceId,
  botId: resourceId,
  expiresAt: z.iso.datetime(),
  state: z.enum(["waiting", "matched", "cancelled", "invalidated", "expired", "confirmed"]),
  candidate: z
    .strictObject({
      telegramBotId: numericId,
      username: z.string(),
      creatorUserId: numericId,
      name: z.string().nullable(),
      creatorName: z.string().nullable(),
    })
    .nullable(),
  registeredBotId: resourceId.nullable(),
});
export type ManagedRequest = z.infer<typeof managedRequest>;
export type ManagedStart = z.infer<typeof startManaged>;
export const confirmManaged = z.strictObject({
  revision: bot.shape.revision,
  telegramBotId: numericId,
  creatorUserId: numericId,
});
export type ManagedConfirmation = z.infer<typeof confirmManaged>;
export type ConnectionRecord = z.infer<typeof connectionRecord>;
export type AssignmentSummary = z.infer<typeof assignmentSummary>;
const token = z.string().max(256).meta({ writeOnly: true });
const editBot = z.strictObject({ revision: bot.shape.revision, token });
export const editConnection = z
  .strictObject({
    revision: bot.shape.revision,
    enabled: z.boolean().optional(),
    settings: settings.optional(),
    moves: z.array(move).min(1).optional(),
    discoveryId: resourceId.optional(),
  })
  .refine((v) => !!v.settings || (v.enabled !== undefined && !v.moves && !v.discoveryId))
  .meta({
    anyOf: [{ required: ["settings"] }, { required: ["enabled"] }],
    dependentRequired: { moves: ["settings"], discoveryId: ["settings"] },
    not: {
      anyOf: [{ required: ["moves", "discoveryId"] }, { required: ["enabled", "discoveryId"] }],
    },
  });
export type ConnectionEdit = z.infer<typeof editConnection>;
export type BotEdit = z.infer<typeof editBot>;
const readiness = z.strictObject({
  revision: z.int(),
  checkedAt: z.iso.datetime(),
  results: z.array(
    z.strictObject({
      checkId: z.string(),
      scope: z.string(),
      agentId: resourceId.optional(),
      status: z.enum(["ready", "warning", "blocked", "unknown"]),
      message: z.string(),
    }),
  ),
});
export type Readiness = z.infer<typeof readiness>;
const kind = z.enum(["user", "group", "topic"]);
const candidate = z.strictObject({
  id: z.string(),
  name: z.string().optional(),
  topicId: z.string().optional(),
  topicName: z.string().optional(),
});
const discovery = z.strictObject({
  botId: resourceId,
  agentId: resourceId,
  id: resourceId,
  kind,
  revision: z.int(),
  expires: z.int(),
  state: z.enum(["waiting", "matched", "cancelled", "expired", "consumed"]),
  candidate: candidate.nullable(),
});
export type Discovery = z.infer<typeof discovery>;
export const directoryRequest = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("topic"),
    revision: bot.shape.revision,
    chatId: groupId.optional(),
  }),
  z.strictObject({ kind: z.enum(["user", "group"]), revision: bot.shape.revision }),
]);
export const directoryDiscovery = discovery.omit({ agentId: true }).extend({
  chatId: groupId.nullable(),
  candidate: directoryEntry.nullable(),
});
export type DirectoryDiscovery = z.infer<typeof directoryDiscovery>;
export type DirectoryRequest = z.infer<typeof directoryRequest>;
const directoryPath = "/api/v1/gateways/telegram/directory",
  directoryDiscoveries = directoryPath + "/bots/{botId}/discoveries",
  byDirectoryDiscovery = directoryDiscoveries + "/{discoveryId}";
const connections = byAgent + "/telegram/connections",
  byConnection = connections + "/{botId}",
  discoveries = byConnection + "/discoveries",
  byDiscovery = discoveries + "/{discoveryId}";
const audit = z.strictObject({
  botId: resourceId,
  username: z.string(),
  chatId: z.string(),
  topicId: z.string(),
  agentId: resourceId,
  revision: z.int(),
  retired: z.string().nullable(),
  active: z.boolean(),
  paused: z.boolean(),
  conversationId: resourceId,
  inputs: z.array(
    z.strictObject({
      requestId: resourceId,
      senderId: z.string(),
      sender: z.string(),
      telegramMessageId: z.string(),
      disposition: z.string(),
      turnId: resourceId.nullable(),
      messageId: resourceId.nullable(),
      originalTurn: resourceId.nullable(),
      text: z.string(),
    }),
  ),
  deliveries: z.array(
    z.strictObject({
      kind: z.string(),
      requestId: resourceId.nullable(),
      state: z.string(),
      messageId: z.string().nullable(),
      diagnostic: z.string().nullable(),
    }),
  ),
  decisions: z.array(
    z.strictObject({
      id: z.string(),
      turnId: resourceId,
      state: z.string(),
      source: z.enum(["management", "telegram"]).nullable(),
      actor: z.string().nullable(),
      choice: z.string().nullable(),
    }),
  ),
});
export type Audit = z.infer<typeof audit>;
const managedRequests = byBot + "/managed-bot-requests",
  byRequest = managedRequests + "/{requestId}";
const tokenAction = z.strictObject({
  revision: bot.shape.revision,
  managerRevision: bot.shape.revision,
});
export const freshContextQuestion =
  "Start a fresh session with the pending message? The chat’s original instructions still apply if set. Earlier messages won’t be sent.";
export const resources = {
  ...mcpResources,
  ...providerResources,
  rotateManagedToken: {
    path: byBot + "/rotate-token",
    method: "POST",
    status: 200,
    summary:
      "Revoke and replace a managed token once. After uncertainty, refresh both revisions before confirming another rotation.",
    input: tokenAction,
    example: { revision: 1, managerRevision: 2 },
    result: botAccount,
  },
  getBotManagement: {
    path: "/api/v1/gateways/telegram/bot-management",
    method: "GET",
    status: 200,
    summary: "List manager readiness, live requests and relationships",
    result: z.strictObject({ accounts: z.array(botManagement) }),
  },
  setManagementMode: {
    path: byBot + "/management-mode",
    method: "PATCH",
    status: 200,
    summary: "Verify and change Bot Management Mode without granting agent access",
    input: botManagement.pick({ revision: true, managerMode: true }),
    example: { revision: 1, managerMode: true },
    result: botManagement,
  },
  startManagedRequest: {
    path: managedRequests,
    method: "POST",
    status: 201,
    summary: "Issue a five-minute request and editable Telegram creation link",
    input: startManaged,
    example: { revision: 2, name: "Developer", username: "Example_DevBot" },
    result: managedRequest.extend({ creationUrl: z.url() }),
  },
  getManagedRequest: {
    path: byRequest,
    method: "GET",
    status: 200,
    summary: "Review observed identities or retrieve the confirmed account ID",
    result: managedRequest,
  },
  cancelManagedRequest: {
    path: byRequest,
    method: "DELETE",
    status: 204,
    summary: "Cancel local registration without deleting a bot in Telegram",
    result: z.void(),
  },
  confirmManagedRequest: {
    path: byRequest + "/confirm",
    method: "POST",
    status: 201,
    summary: "Verify both reviewed IDs and register an idle account",
    input: confirmManaged,
    example: { revision: 2, telegramBotId: "12345", creatorUserId: "98765" },
    result: botAccount,
  },
  telegramAudit: {
    method: "GET",
    path: byChat + "/telegram",
    status: 200,
    summary: "Read Telegram route, authors, decisions and delivery outcomes",
    result: audit,
  },
  getDirectory: {
    path: directoryPath,
    method: "GET",
    status: 200,
    summary: "List saved Telegram users, groups and topics",
    result: directory,
  },
  startDirectoryDiscovery: {
    path: directoryDiscoveries,
    method: "POST",
    status: 201,
    summary: "Create a five-minute directory command without an agent",
    input: directoryRequest,
    example: { kind: "topic", revision: 1, chatId: "-100" },
    result: directoryDiscovery.extend({ command: z.string() }),
  },
  getDirectoryDiscovery: {
    path: byDirectoryDiscovery,
    method: "GET",
    status: 200,
    summary: "Review the matched Telegram identity without the command",
    result: directoryDiscovery,
  },
  cancelDirectoryDiscovery: {
    path: byDirectoryDiscovery,
    method: "DELETE",
    status: 204,
    summary: "Cancel directory detection",
    result: z.void(),
  },
  confirmDirectoryDiscovery: {
    path: byDirectoryDiscovery + "/confirm",
    method: "POST",
    status: 200,
    summary: "Save the matched identity without granting access",
    input: z.strictObject({ revision: bot.shape.revision }),
    example: { revision: 1 },
    result: directoryEntry,
  },
  startDiscovery: {
    path: discoveries,
    method: "POST",
    status: 201,
    summary: "Create a five-minute detection command",
    input: z.strictObject({ kind, revision: bot.shape.revision }),
    example: { kind: "topic", revision: 2 },
    result: discovery.extend({ command: z.string() }),
  },
  getDiscovery: {
    path: byDiscovery,
    method: "GET",
    status: 200,
    summary: "Inspect the candidate without the code",
    result: discovery,
  },
  cancelDiscovery: {
    path: byDiscovery,
    method: "DELETE",
    status: 204,
    summary: "Cancel detection",
    result: z.void(),
  },
  checkBot: {
    path: byBot + "/check",
    method: "POST",
    status: 200,
    summary: "Check Telegram readiness without consuming updates",
    result: readiness,
  },
  listBots: {
    path: bots,
    method: "GET",
    status: 200,
    summary: "List Telegram bot accounts",
    result: z.strictObject({ bots: z.array(botAccount) }),
  },
  getBot: {
    path: byBot,
    method: "GET",
    status: 200,
    summary: "Inspect Telegram bot identity and health",
    result: botAccount,
  },
  createBot: {
    path: bots,
    method: "POST",
    status: 201,
    summary: "Verify and register an idle Telegram bot",
    input: z.strictObject({ token }),
    example: { token: "REDACTED" },
    result: botAccount,
  },
  editBot: {
    path: byBot,
    method: "PATCH",
    status: 200,
    summary: "Replace the token for the same unlinked bot at the given revision",
    input: editBot,
    maxBytes: 262144,
    example: { revision: 1, token: "REDACTED" },
    result: botAccount,
  },
  getAssignments: {
    path: byBot + "/assignments",
    method: "GET",
    status: 200,
    summary:
      "Review reserved assignments and their effective audiences, including disabled connections",
    result: assignmentSummary,
  },
  listConnections: {
    path: connections,
    method: "GET",
    status: 200,
    summary: "List one agent's Telegram connections",
    result: z.strictObject({ connections: z.array(connectionRecord) }),
  },
  createConnection: {
    path: connections,
    method: "POST",
    status: 201,
    summary: "Connect a registered bot to this agent without enabling access",
    input: connectionRecord.pick({ botId: true, revision: true }),
    example: { botId: exampleId, revision: 1 },
    result: connectionRecord,
  },
  getConnection: {
    path: byConnection,
    method: "GET",
    status: 200,
    summary: "Inspect one saved Telegram connection",
    result: connectionRecord,
  },
  editConnection: {
    path: byConnection,
    method: "PATCH",
    status: 200,
    summary:
      "Update one connection at the shared bot revision. Settings may include confirmed moves or a discovery ID. Confirm discoveries without changing enablement.",
    input: editConnection,
    maxBytes: 262144,
    example: { revision: 2, enabled: true },
    result: connectionRecord,
  },
  deleteConnection: {
    path: byConnection,
    method: "DELETE",
    status: 204,
    summary: "Disconnect this agent at the current bot revision",
    result: z.void(),
  },
  checkConnection: {
    path: byConnection + "/check",
    method: "POST",
    status: 200,
    summary: "Check shared bot health and this connection's readiness",
    result: readiness,
  },
  deleteBot: {
    path: byBot,
    method: "DELETE",
    status: 204,
    summary: "Remove the Telegram bot and its credentials",
    result: z.void(),
  },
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
    summary: freshContextQuestion,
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
  conversationDebug: {
    method: "GET",
    path: byChat + "/debug",
    status: 200,
    summary: "Watch sensitive live runtime traffic for one conversation without replay",
    result: debugEvent,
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
    summary: "Create an agent from a configured runtime. Workspace defaults to scratch.",
    input: createAgent,
    maxBytes: 128 * 1024,
    example: { name: "Developer", ...exampleBinding },
    result: agent,
  },
  editAgent: {
    method: "PATCH",
    path: byAgent,
    status: 200,
    summary:
      "Edit an agent. Only environment changes lock prior chats. Null clears instructions for new chats.",
    input: editAgent,
    maxBytes: 128 * 1024,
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
