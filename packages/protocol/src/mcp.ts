import { z } from "zod";
import { owner, sessionBinding } from "./sessions";

export const mcpLimits = { concurrent: 16, catalog: 4 * 1024 * 1024, tools: 1024, calls: 256 };
const uuid = z.uuidv4();
const id = z
  .string()
  .refine((value) => value.startsWith("m:") && uuid.safeParse(value.slice(2)).success);
const rpc = { jsonrpc: z.literal("2.0") };
const scope = { owner, catalogId: uuid };
const alias = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const declaration = z.strictObject({
  name: alias,
  description: z.string().optional(),
  inputSchema: z.looseObject({ type: z.literal("object") }),
  handle: uuid,
});
const jsonObject = z.record(z.string(), z.unknown());
export const mcpRequest = z.discriminatedUnion("method", [
  z.strictObject({
    ...rpc,
    id,
    method: z.literal("mcp.list"),
    params: z.strictObject({ ...scope, offset: z.int().nonnegative() }),
  }),
  z.strictObject({
    ...rpc,
    id,
    method: z.literal("mcp.call"),
    params: z.strictObject({
      ...scope,
      session: sessionBinding,
      handle: uuid,
      arguments: jsonObject,
    }),
  }),
]);
export const mcpCancel = z.strictObject({
  ...rpc,
  method: z.literal("mcp.cancel"),
  params: z.strictObject({ owner, requestId: id }),
});
export const mcpInbound = z.union([mcpRequest, mcpCancel]);
export const mcpResult = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("page"),
    tools: z.array(declaration).max(mcpLimits.tools),
    next: z.int().positive().nullable(),
  }),
  z.strictObject({
    kind: z.literal("result"),
    content: z.array(z.strictObject({ type: z.literal("text"), text: z.string() })),
    structuredContent: jsonObject.optional(),
  }),
  z.strictObject({
    kind: z.literal("failure"),
    reason: z.enum(["denied", "unavailable", "uncertain", "failed", "cancelled", "busy"]),
  }),
]);
export const mcpReply = z.strictObject({
  ...rpc,
  id,
  result: z.strictObject({ owner, value: mcpResult }),
});
export type McpDeclaration = z.infer<typeof declaration>;
export type McpRequest = z.infer<typeof mcpRequest>;
export type McpInbound = z.infer<typeof mcpInbound>;
export type McpResult = z.infer<typeof mcpResult>;
export type McpReply = z.infer<typeof mcpReply>;
