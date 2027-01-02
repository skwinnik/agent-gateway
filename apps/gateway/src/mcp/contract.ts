import { baseUrl, headerName, headerValue } from "@agent-gateway/protocol";
import { z } from "zod";
import { name } from "../contract";

export const mcpFailures = {
  timeout: [504, "The MCP request timed out."],
  mcp_server_not_found: [404, "No MCP server has that ID."],
  mcp_connection_not_found: [404, "This agent is not connected to the MCP server."],
  mcp_conflict: [409, "Settings changed. Reload and review your changes."],
  mcp_key_unavailable: [503, "Restore the matching private mcp.key file."],
  mcp_auth_failed: [502, "The server rejected the credentials. Check the token and headers."],
  mcp_unavailable: [502, "Cannot load tools. Check the MCP endpoint and retry."],
} as const;

// URL normalizes alternate IPv4 spellings and IPv4-mapped IPv6 addresses.
export function safeHost(host: string) {
  const value = host.toLowerCase().replace(/\.$/, "");
  return !/^(?:169\.254\.|0\.|100\.100\.100\.200$|168\.63\.129\.16$|metadata\.google\.internal$|\[(?:fe[89ab]|::(?:ffff:)?(?:a9fe:|0:|6464:64c8|a83f:8110)|fd00:ec2::254\]|::\]))/.test(
    value,
  );
}
const url = baseUrl.refine((value) => URL.canParse(value) && safeHost(new URL(value).hostname));
const fieldName = headerName.refine(
  (key) =>
    !/^(?:accept|origin|mcp-.*|last-event-id|proxy-authorization|sec-.*|via|x-original-url|x-rewrite-url|content-encoding|content-range)$/i.test(
      key,
    ),
);
const secret = headerValue.describe("Write only. Supply a literal value.");
const field = z.strictObject({ name: fieldName, value: secret });
const auth = z.enum(["none", "bearer", "custom"]);
const revision = z.uuidv4();
const serverId = z.uuidv4();
const fields = { name, url, auth };
function distinct(input: { auth?: string; headers?: { name: string }[] }) {
  const names = input.headers?.map((h) => h.name.toLowerCase()) ?? [];
  if (input.auth === "bearer") names.push("authorization");
  return names.length === new Set(names).size;
}
export const newServer = z
  .strictObject({
    ...fields,
    token: secret.optional(),
    headers: z.array(field).max(16).optional(),
  })
  .refine(distinct)
  .refine(
    (v) =>
      (v.auth === "bearer") === (v.token !== undefined) &&
      (v.auth !== "custom" || !!v.headers?.length),
  );
export const editServer = z
  .strictObject({
    ...z.object(fields).partial().shape,
    revision,
    token: secret.optional(),
    headers: z
      .array(field.partial({ value: true }))
      .max(16)
      .optional()
      .describe("Replace all headers. Omit a saved value only at the same URL."),
  })
  .refine(distinct)
  .refine(
    (v) =>
      Object.keys(v).length > 1 &&
      (!v.token || !v.auth || v.auth === "bearer") &&
      !(v.auth === "custom" && v.headers?.length === 0),
  );

const toolName = z
  .string()
  .min(1)
  .max(512)
  .regex(/^(?!\*$)(?=.*\S)[^\p{Cc}\p{Cf}]+$/u);
export const mcpTool = z.strictObject({
  name: toolName,
  description: z.string().optional(),
  inputSchema: z.looseObject({ type: z.literal("object") }),
});
const catalogFields = {
  catalogRevision: revision,
  freshness: z.enum(["unloaded", "current", "stale"]),
};
export const catalog = z.strictObject({ serverId, ...catalogFields, tools: z.array(mcpTool) });
const lastCheck = z.strictObject({
  at: z.iso.datetime(),
  operation: z.enum(["check", "refresh"]).optional(),
  status: z.enum(["ok", "mcp_auth_failed", "mcp_unavailable", "mcp_key_unavailable", "timeout"]),
  toolCount: z.int().nonnegative().nullable(),
});
export const server = z
  .strictObject({
    ...fields,
    serverId,
    revision,
    hasToken: z.boolean(),
    headers: z.array(z.strictObject({ name: fieldName, hasValue: z.literal(true) })).max(16),
    lastCheck: lastCheck.nullable(),
    ...catalogFields,
    toolCount: z.int().nonnegative(),
    agents: z.array(z.strictObject({ agentId: z.uuidv4(), name })),
  })
  .refine(distinct)
  .refine(
    (v) => (v.auth === "bearer") === v.hasToken && (v.auth !== "custom" || v.headers.length > 0),
  );
export const reviewed = z.strictObject({ revision });
export const level = z.enum(["disabled", "ask", "allow"]);
const access = z
  .array(z.strictObject({ name: toolName, level }))
  .max(1024)
  .refine((items) => new Set(items.map((item) => item.name)).size === items.length);
const selection = { serverRevision: revision, catalogRevision: revision, access };
export const connect = z.strictObject({ serverId, ...selection });
export const replace = z.strictObject({ revision, ...selection });
export const connection = z.strictObject({ agentId: z.uuidv4(), serverId, revision, ...selection });
export type NewServer = z.infer<typeof newServer>;
export type EditServer = z.infer<typeof editServer>;
export type McpServer = z.infer<typeof server>;
export type McpTool = z.infer<typeof mcpTool>;
export type Catalog = z.infer<typeof catalog>;
export type Connect = z.infer<typeof connect>;
export type Replace = z.infer<typeof replace>;
export type Connection = z.infer<typeof connection>;
export type Level = z.infer<typeof level>;

const servers = "/api/v1/integrations/mcp/servers",
  byId = servers + "/{serverId}";
const links = "/api/v1/agents/{agentId}/mcp/connections",
  link = links + "/{serverId}";
const sample = "11111111-1111-4111-8111-111111111111";
const exampleSelection = {
  serverRevision: sample,
  catalogRevision: sample,
  access: [{ name: "read", level: "ask" }],
};
export const mcpResources = {
  listMcpServers: {
    path: servers,
    method: "GET",
    summary: "List shared MCP servers",
    result: z.strictObject({ servers: z.array(server) }),
    status: 200,
  },
  getMcpServer: {
    path: byId,
    method: "GET",
    summary: "Inspect a shared MCP server",
    result: server,
    status: 200,
  },
  createMcpServer: {
    path: servers,
    method: "POST",
    summary:
      "Save a Streamable HTTP endpoint. Bearer requires a token and Custom requires headers. OAuth is unavailable.",
    result: server,
    status: 201,
    input: newServer,
    example: { name: "Tasks", url: "https://example.test/mcp", auth: "none" },
    maxBytes: 1024 * 1024,
  },
  editMcpServer: {
    path: byId,
    method: "PATCH",
    summary: "Edit settings. A new URL requires fresh credentials and clears tools and access.",
    result: server,
    status: 200,
    input: editServer,
    example: { revision: sample, name: "Project" },
    maxBytes: 1024 * 1024,
  },
  deleteMcpServer: {
    path: byId,
    method: "DELETE",
    summary: "Remove a server and revoke its connections",
    result: z.void(),
    status: 204,
  },
  checkMcpServer: {
    path: byId + "/check",
    method: "POST",
    summary: "Check discovery without publishing tools",
    result: server,
    status: 200,
    input: reviewed,
    example: { revision: sample },
    maxBytes: 1024 * 1024,
  },
  refreshMcpTools: {
    path: byId + "/refresh",
    method: "POST",
    summary: "Replace the catalog and disable new and changed tools",
    result: server,
    status: 200,
    input: reviewed,
    example: { revision: sample },
    maxBytes: 1024 * 1024,
  },
  getMcpTools: {
    path: byId + "/tools",
    method: "GET",
    summary: "Read the saved catalog",
    result: catalog,
    status: 200,
  },
  listMcpConnections: {
    path: links,
    method: "GET",
    summary: "List agent MCP assignments",
    result: z.strictObject({ connections: z.array(connection) }),
    status: 200,
  },
  connectMcp: {
    path: links,
    method: "POST",
    summary: "Connect a saved server to one agent",
    result: connection,
    status: 201,
    input: connect,
    example: { serverId: sample, ...exampleSelection },
    maxBytes: 1024 * 1024,
  },
  getMcpConnection: {
    path: link,
    method: "GET",
    summary: "Read the current choices for each tool",
    result: connection,
    status: 200,
  },
  editMcpConnection: {
    path: link,
    method: "PATCH",
    summary: "Replace access. Omitted tools become disabled.",
    result: connection,
    status: 200,
    input: replace,
    example: { revision: sample, ...exampleSelection },
    maxBytes: 1024 * 1024,
  },
  disconnectMcp: {
    path: link,
    method: "DELETE",
    summary: "Disconnect and revoke access",
    result: z.void(),
    status: 204,
  },
} as const;
