import { mcpFailures } from "./mcp/contract";
import { modelFailures, providerFailures } from "./provider-contract";
import { assignmentConflict } from "./telegram/policy";
import {
  daemonId,
  effectiveRuntimeId as runtimeId,
  runtimeFailures,
  revision,
  maxRuntimeBody,
} from "@agent-gateway/protocol";
import { z } from "zod";
import {
  telegramFailures,
  eventQuery,
  mcpSnapshot,
  mcpTurnChange,
  turnChange,
  filters,
  historyFailures,
  resources,
  resourceId,
} from "./resources";
import {
  api,
  failures,
  maxBodyBytes,
  runtimeMethods,
  runtimeApi,
  runtimeResults,
  needsRevision,
} from "./contract";

function json(schema: z.ZodType) {
  return { "application/json": { schema: z.toJSONSchema(schema) } };
}

function failure(status: keyof typeof failures) {
  const { code, message } = failures[status];
  return {
    description: message,
    content: json(
      z.strictObject({ error: z.strictObject({ code: z.literal(code), message: z.string() }) }),
    ),
  };
}

const common = { 403: failure(403), 500: failure(500) };
const paths: Record<string, Record<string, unknown>> = {};
for (const [operationId, route] of Object.entries(api)) {
  const { path, method, summary, status, result } = route;
  const byId = path === api.detail.path;
  paths[path] ??= {};
  paths[path][method.toLowerCase()] = {
    operationId,
    summary,
    ...("input" in route && {
      requestBody: {
        required: true,
        description: `Send at most ${maxBodyBytes} bytes of JSON. Choose run for a foreground process or setup to install a service.`,
        content: {
          "application/json": {
            schema: z.toJSONSchema(route.input),
            example: { name: "Build Mac", mode: "run" },
          },
        },
      },
    }),
    ...(byId && {
      parameters: [
        { name: "daemonId", in: "path", required: true, schema: z.toJSONSchema(daemonId) },
      ],
    }),
    responses: {
      [status]: {
        description: summary,
        ...(status !== 204 && {
          content:
            "event" in route
              ? {
                  "text/event-stream": {
                    schema: {
                      type: "string",
                      description: `On connection and every change, event: ${route.event} carries the full list as JSON in data. Replace the previous snapshot, including after reconnect. No cursor is required.`,
                    },
                    example: `event: ${route.event}\ndata: {"daemons":[]}\n\n`,
                    "x-event-data-schema": z.toJSONSchema(result),
                  },
                }
              : json(result),
        }),
        ...(route === api.create && {
          headers: { "Cache-Control": { schema: { type: "string", const: "no-store" } } },
        }),
      },
      ...common,
      ...((byId || route === api.create) && { 400: failure(400) }),
      ...(byId && { 404: failure(404) }),
    },
  };
}

const fingerprint = "a".repeat(64);
const examples = {
  detected: { kind: "detected", id: "opencode", fingerprint },
  registry: {
    kind: "registry",
    registryId: "example",
    version: "1.0.0",
    distribution: "npx",
    fingerprint,
  },
  custom: {
    kind: "custom",
    command: "/opt/tools/my-agent",
    args: ["acp"],
    env: { AGENT_PROFILE: "work" },
  },
};
const errors = Object.fromEntries(
  [400, 404, 409, 422, 502, 503, 504].map((status) => {
    const entries = Object.entries(runtimeFailures).filter(([, value]) => value[0] === status);
    const codes = entries.map(([key]) => key);
    if (status === 404) codes.push("daemon_not_found");
    return [
      status,
      {
        description:
          entries.map(([code, [, message]]) => code + " — " + message).join(" ") +
          (status === 404 ? " The daemon ID may also be unknown." : ""),
        content: json(
          z.strictObject({ error: z.strictObject({ code: z.enum(codes), message: z.string() }) }),
        ),
      },
    ];
  }),
);
for (const method of runtimeMethods) {
  const route = runtimeApi[method];
  const parameters: { name: string; in: string; required: boolean; schema: unknown }[] = [
    { name: "daemonId", in: "path", required: true, schema: z.toJSONSchema(daemonId) },
  ];
  if (route.path.includes("{runtimeId}"))
    parameters.push({
      name: "runtimeId",
      in: "path",
      required: true,
      schema: z.toJSONSchema(runtimeId),
    });
  if (needsRevision(method))
    parameters.push({
      name: "revision",
      in: "query",
      required: true,
      schema: z.toJSONSchema(revision),
    });
  paths[route.path] ??= {};
  paths[route.path][route.method.toLowerCase()] = {
    operationId: method,
    summary: route.summary,
    tags: ["Runtimes"],
    parameters,
    description:
      "Use builtin%3Api in a path or builtin:pi in JSON. The built-in runtime is read-only. Adding, replacing or deleting it returns 409 runtime_read_only. Settings are write-only. Checks verify initialization only. Refresh after conflicts or uncertain outcomes. Never automatically repeat a launch.",
    ...("input" in route && {
      requestBody: {
        required: true,
        description: `Maximum ${maxRuntimeBody} bytes. Copy the fingerprint and selection fields from discovery. Confirming may download and run third-party software.`,
        content: {
          "application/json": {
            schema: z.toJSONSchema(route.input),
            examples: Object.fromEntries(
              Object.entries(examples).map(([key, selection]) => [
                key,
                { value: { ...(method === "runtimes.add" && { runtimeId: "work" }), selection } },
              ]),
            ),
          },
        },
      },
    }),
    responses: {
      [route.status]: { description: route.summary, content: json(runtimeResults[method]) },
      ...common,
      ...errors,
    },
  };
}

const conversationId = "c50f7b19-b426-48d3-83a2-808a31fc9987";
const createdAt = "2026-01-01T00:00:00.000Z";
const initial = resources.conversationEvents.result.parse({
  conversationId,
  availability: "available",
  cursor: 0,
  turns: [],
  conversation: {
    conversationId,
    agentId: "2dfa85a5-16b2-4c0a-b6a6-fb8cf2518b06",
    agentName: "Developer",
    source: "web",
    status: "active",
    canSend: true,
    title: null,
    preview: null,
    archivedAt: null,
    lastActivityAt: createdAt,
    createdAt,
    agentDeleted: false,
    agentAvailable: true,
    readOnlyReason: null,
    messageCount: 0,
    messages: [],
    snapshot: {
      daemonId: "e3460132-1c70-4d55-ae05-3b0261dda992",
      workspace: "/srv/app",
      runtimeId: "work",
      daemonName: "Studio",
      environmentRevision: 1,
    },
  },
});
const { text, requestId } = resources.submitTurn.example;
const messageId = "376eac57-08d0-41f3-8930-825003d777b5";
const turnId = "432a07b4-c4c8-4eda-85c6-5673bb0a85e3";
const debugExamples = [
  { type: "status", status: "connecting" },
  { type: "status", status: "live" },
  {
    type: "context",
    sample: "attachment",
    at: 1767261600000,
    runtime: "pi",
    agent: { mode: "replace", text: "Answer briefly." },
    original: null,
  },
  {
    type: "exchange",
    turnId,
    record: {
      at: 1767261601000,
      source: "gateway",
      direction: "out",
      operation: "sessions.start",
      phase: "request",
      data: { text: "Hello", instructions: null, omitted: true },
    },
  },
  { type: "gap", turnId, reason: "loss" },
].map((e, i) =>
  resources.conversationDebug.result.parse({ ...e, conversationId, sequence: i + 1 }),
);
const accepted = turnChange.parse({
  ...initial,
  cursor: 1,
  turnId,
  conversation: {
    ...initial.conversation,
    title: text,
    preview: text,
    messageCount: 1,
    messages: [{ messageId, role: "user", text, simulated: false, createdAt }],
  },
  turns: [
    {
      turnId,
      conversationId,
      requestId,
      userMessageId: messageId,
      state: "preparing",
      messageIds: [messageId],
      createdAt,
      updatedAt: createdAt,
      finishedAt: null,
      tools: [],
      permissions: [],
      freshContext: false,
      promptAuthorized: false,
      reconnecting: false,
      choiceBy: null,
      stopReason: null,
      failure: null,
    },
  ],
});

for (const [operationId, route] of Object.entries(resources)) {
  const { path, method, summary, status, result } = route;
  const parameters: { name: string; in: string; required: boolean; schema: unknown }[] = [];
  const key = path.match(/\{(\w+)\}/)?.[1];
  for (const [, name] of path.matchAll(/\{(\w+)\}/g))
    parameters.push({ name, in: "path", required: true, schema: z.toJSONSchema(resourceId) });
  if (route === resources.deleteMcpServer || route === resources.disconnectMcp)
    parameters.push({
      name: "revision",
      in: "query",
      required: true,
      schema: z.toJSONSchema(resourceId),
    });
  if (route === resources.deleteConnection)
    parameters.push({
      name: "revision",
      in: "query",
      required: true,
      schema: z.toJSONSchema(z.int().positive()),
    });
  const saving = route === resources.createAgent || route === resources.editAgent;
  if (route === resources.conversationEvents)
    parameters.push({
      name: "include",
      in: "query",
      required: false,
      schema: z.toJSONSchema(eventQuery.shape.include.unwrap()),
    });
  if (route === resources.listConversations)
    for (const [name, schema] of Object.entries(filters.shape))
      parameters.push({
        name,
        in: "query",
        required: false,
        schema: z.toJSONSchema(schema.unwrap()),
      });
  const codes: Record<string, readonly [number, string]> = {
    ...(path.includes("/mcp/") && mcpFailures),
    ...(route === resources.listProviderModels
      ? {
          ...modelFailures,
          daemon_not_found: [404, failures[404].message] as const,
          provider_not_found: providerFailures.provider_not_found,
          provider_key_not_found: providerFailures.provider_key_not_found,
          provider_key_unavailable: providerFailures.provider_key_unavailable,
          unsupported_daemon: runtimeFailures.unsupported_daemon,
          daemon_unavailable: runtimeFailures.daemon_unavailable,
          busy: runtimeFailures.busy,
          timeout: runtimeFailures.timeout,
        }
      : path.startsWith(resources.listProviders.path) && providerFailures),
    ...(path.includes("/telegram/") && {
      ...(route === resources.rotateManagedToken && {
        telegram_rotation_uncertain: telegramFailures.telegram_rotation_uncertain,
      }),
      ...((route === resources.rotateManagedToken ||
        route === resources.setManagementMode ||
        route === resources.startManagedRequest ||
        route === resources.confirmManagedRequest) && {
        telegram_manager_unavailable: telegramFailures.telegram_manager_unavailable,
        telegram_bot_changed: telegramFailures.telegram_bot_changed,
        telegram_unavailable: telegramFailures.telegram_unavailable,
        telegram_key_unavailable: telegramFailures.telegram_key_unavailable,
        invalid_bot_token: telegramFailures.invalid_bot_token,
        telegram_identity_mismatch: telegramFailures.telegram_identity_mismatch,
      }),
      ...(route === resources.startManagedRequest && {
        telegram_managed_request_conflict: telegramFailures.telegram_managed_request_conflict,
      }),
      ...(route === resources.confirmManagedRequest && {
        telegram_bot_exists: telegramFailures.telegram_bot_exists,
      }),
      ...(path.includes("{requestId}") && {
        telegram_managed_request_not_found: telegramFailures.telegram_managed_request_not_found,
      }),
      ...((route === resources.confirmManagedRequest ||
        route === resources.cancelManagedRequest) && {
        telegram_managed_request_invalid: telegramFailures.telegram_managed_request_invalid,
      }),
      ...((path.includes("{botId}") || route === resources.createConnection) && {
        telegram_bot_not_found: telegramFailures.telegram_bot_not_found,
      }),
      ...((route === resources.createBot || route === resources.editBot) && {
        invalid_bot_token: telegramFailures.invalid_bot_token,
        telegram_unavailable: telegramFailures.telegram_unavailable,
        telegram_key_unavailable: telegramFailures.telegram_key_unavailable,
        ...(route === resources.createBot
          ? { telegram_bot_exists: telegramFailures.telegram_bot_exists }
          : {
              telegram_identity_mismatch: telegramFailures.telegram_identity_mismatch,
              telegram_bot_managed: telegramFailures.telegram_bot_managed,
            }),
      }),
      ...((route === resources.editBot ||
        route === resources.editConnection ||
        route === resources.createConnection ||
        route === resources.deleteConnection ||
        route === resources.checkConnection ||
        route === resources.startDirectoryDiscovery ||
        route === resources.startDiscovery ||
        route === resources.checkBot) && {
        telegram_bot_changed: telegramFailures.telegram_bot_changed,
      }),
      ...((route === resources.editConnection || path.includes("/discoveries")) && {
        telegram_discovery_invalid: telegramFailures.telegram_discovery_invalid,
      }),
      ...(path.includes("/connections/{botId}") &&
        !path.includes("{discoveryId}") && {
          telegram_connection_not_found: telegramFailures.telegram_connection_not_found,
        }),
      ...(route === resources.editConnection && {
        telegram_assignment_conflict: telegramFailures.telegram_assignment_conflict,
      }),
      ...(route === resources.createConnection && {
        telegram_connection_exists: telegramFailures.telegram_connection_exists,
        agent_not_found: historyFailures.agent_not_found,
        agent_unavailable: historyFailures.agent_unavailable,
      }),
    }),
    ...(saving && runtimeFailures),
    ...((route === resources.enqueueMessage ||
      route === resources.resumeQueue ||
      route === resources.submitTurn ||
      route === resources.continueTurn) && {
      provider_key_unavailable: providerFailures.provider_key_unavailable,
      unsupported_daemon: runtimeFailures.unsupported_daemon,
    }),
    ...(path.includes("/queue") && {
      source_read_only: historyFailures.source_read_only,
      conversation_read_only: historyFailures.conversation_read_only,
      ...(route === resources.resumeQueue && {
        turn_conflict: historyFailures.turn_conflict,
        turn_in_progress: historyFailures.turn_in_progress,
        daemon_unavailable: runtimeFailures.daemon_unavailable,
        unsupported_daemon: runtimeFailures.unsupported_daemon,
      }),
      ...(route === resources.enqueueMessage && {
        request_conflict: historyFailures.request_conflict,
      }),
    }),
    ...(path.includes("/turns") && {
      ...(path.includes("{turnId}") && { turn_not_found: historyFailures.turn_not_found }),
      ...(method === "POST" && { turn_conflict: historyFailures.turn_conflict }),
      ...(route === resources.decidePermission && {
        permission_not_found: historyFailures.permission_not_found,
        permission_conflict: historyFailures.permission_conflict,
      }),
      ...(route === resources.submitTurn && {
        request_conflict: historyFailures.request_conflict,
        queue_pending: historyFailures.queue_pending,
        turn_in_progress: historyFailures.turn_in_progress,
      }),
      ...(method === "POST" &&
        route !== resources.cancelTurn && {
          source_read_only: historyFailures.source_read_only,
          conversation_read_only: historyFailures.conversation_read_only,
          daemon_unavailable: runtimeFailures.daemon_unavailable,
          unsupported_daemon: runtimeFailures.unsupported_daemon,
        }),
    }),
    invalid_request: [400, "Check the ID, query and JSON fields."],
    ...(saving && { daemon_not_found: [404, failures[404].message] }),
    ...(key === "agentId" &&
      route !== resources.getConnection &&
      route !== resources.deleteConnection && { agent_not_found: historyFailures.agent_not_found }),
    ...(route === resources.editAgent && { agent_changed: historyFailures.agent_changed }),
    ...(route === resources.createConversation && {
      agent_not_found: historyFailures.agent_not_found,
      agent_unavailable: historyFailures.agent_unavailable,
    }),
    ...(key === "conversationId" && {
      conversation_not_found: historyFailures.conversation_not_found,
    }),
    ...(route === resources.sendMessage && {
      conversation_read_only: historyFailures.conversation_read_only,
      source_read_only: historyFailures.source_read_only,
    }),
  };
  const responses: Record<number, unknown> = {
    ...common,
    [status]: {
      description: summary,
      ...(status !== 204 && {
        content:
          route === resources.conversationDebug
            ? {
                "text/event-stream": {
                  schema: {
                    type: "string",
                    description:
                      "Sensitive, live only. Wait for live status. An unavailable status ends the stream. Sequence restarts for each connection. A gap means evidence was lost. No resume cursor, caching or proxy buffering.",
                  },
                  "x-event-data-schema": Object.fromEntries(
                    resources.conversationDebug.result.options.map((option) => [
                      option.shape.type.value,
                      z.toJSONSchema(option),
                    ]),
                  ),
                  example: debugExamples
                    .map((e) => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n")
                    .join(""),
                },
              }
            : route === resources.conversationEvents
              ? {
                  "text/event-stream": {
                    schema: {
                      type: "string",
                      description:
                        "Snapshots and turn events replace the conversation, turns and waiting messages. An omitted queue is empty. Reconnect for a snapshot on gaps. Set include=mcp once to receive optional tools[].mcp.server and tools[].mcp.remoteTool together on both events. The default omits mcp. Calls without recorded names remain unchanged.",
                    },
                    "x-event-data-schema": {
                      snapshot: z.toJSONSchema(result),
                      turn: z.toJSONSchema(turnChange),
                    },
                    "x-mcp-event-data-schema": {
                      snapshot: z.toJSONSchema(mcpSnapshot),
                      turn: z.toJSONSchema(mcpTurnChange),
                    },
                    example: `event: snapshot\ndata: ${JSON.stringify(initial)}\n\nevent: turn\ndata: ${JSON.stringify(accepted)}\n\n`,
                  },
                }
              : json(result),
      }),
      headers: {
        "Cache-Control": { schema: { type: "string", const: "no-store" } },
        ...(route === resources.conversationDebug && {
          "X-Accel-Buffering": { schema: { type: "string", const: "no" } },
        }),
      },
    },
  };
  if (route === resources.submitTurn)
    responses[200] = {
      description: "Existing request with identical text. No second dispatch.",
      content: json(result),
    };
  for (const errorStatus of new Set(Object.values(codes).map(([s]) => s))) {
    const entries = Object.entries(codes).filter(([, [s]]) => s === errorStatus);
    responses[errorStatus] = {
      description: entries.map(([code, [, message]]) => code + " — " + message).join(" "),
      content: json(
        z.strictObject({
          error:
            route === resources.editConnection && errorStatus === 409
              ? z.union([
                  z.strictObject({
                    code: z.literal("telegram_assignment_conflict"),
                    message: z.string(),
                    conflict: assignmentConflict,
                  }),
                  z.strictObject({
                    code: z.enum(
                      entries
                        .map(([code]) => code)
                        .filter((code) => code !== "telegram_assignment_conflict"),
                    ),
                    message: z.string(),
                  }),
                ])
              : z.strictObject({
                  code: z.enum(entries.map(([code]) => code)),
                  message: z.string(),
                }),
        }),
      ),
    };
  }
  paths[path] ??= {};
  paths[path][method.toLowerCase()] = {
    operationId,
    summary,
    parameters,
    tags: [
      path.includes("/mcp/")
        ? "MCP"
        : path.startsWith(resources.listProviders.path)
          ? "Providers"
          : path.includes("/telegram")
            ? "Telegram"
            : path.startsWith(resources.listAgents.path)
              ? "Agents"
              : "Conversations",
    ],
    responses,
    ...("input" in route && {
      requestBody: {
        required: true,
        description: `Maximum ${"maxBytes" in route ? route.maxBytes : maxBodyBytes} bytes of JSON.`,
        content: {
          "application/json": { schema: z.toJSONSchema(route.input), example: route.example },
        },
      },
    }),
  };
}

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "Agent Gateway management API",
    version: "1.0.0",
    description:
      "No login is required. Anyone with access can read transcripts and workspace paths, manage agents, create and permanently delete daemons and run software as connected daemon accounts. Protect all paths. Creating a daemon returns a private command once.",
  },
  paths,
};
export function worktreeOpenapi() {
  const operation = paths[api.create.path].post as { requestBody: unknown };
  return {
    ...openapi,
    paths: {
      ...paths,
      [api.create.path]: {
        ...paths[api.create.path],
        post: {
          ...operation,
          requestBody: {
            required: true,
            description: "Worktree development supports foreground launch only.",
            content: json(api.create.input.extend({ mode: z.literal("run") })),
          },
        },
      },
    },
  };
}
