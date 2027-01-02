import { z } from "zod";
import { assistantsProtocol, modelsProtocol, debugProtocol, mcpProtocol } from "./assistants";
import { steeringProtocol, sessionsProtocol } from "./sessions";
import { runtimeProtocol } from "./runtimes";

export const subprotocol = "agent-gateway.v1";
export const registrationProtocols = [
  mcpProtocol,
  debugProtocol,
  modelsProtocol,
  assistantsProtocol,
  steeringProtocol,
  sessionsProtocol,
  runtimeProtocol,
  subprotocol,
];

// Only direct, same-account WSS connections can share a local certificate.
export function loopbackCertificate(url: URL) {
  if (url.protocol !== "wss:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    return;
  const host = url.hostname === "[::1]" ? "ipv6" : url.hostname;
  return `loopback-${host}-${url.port || "443"}.pem`;
}

export const endpoint = z.string().refine((value) => {
  if (!/^wss:\/\/[^/]/i.test(value) || /[\s#\\]/.test(value) || !URL.canParse(value)) return false;
  const parsed = new URL(value);
  return !parsed.username && !parsed.password && !value.split(/[/?]/)[2].includes("@");
});
export const daemonId = z.uuidv4();
export const setupToken = z.string().regex(/^st_[A-Za-z0-9_-]{43}$/);
export const daemonKey = z.string().regex(/^dk_[A-Za-z0-9_-]{43}$/);
export const maxMessage = 4096;

const envelope = {
  jsonrpc: z.literal("2.0"),
  id: z.union([z.int().nonnegative(), z.string().min(1).max(64)]),
};
export const request = z.discriminatedUnion("method", [
  z.strictObject({
    ...envelope,
    method: z.literal("daemon.enroll"),
    params: z.strictObject({ token: setupToken, expectedDaemonId: daemonId.optional() }),
  }),
  z.strictObject({
    ...envelope,
    method: z.literal("daemon.auth"),
    params: z.strictObject({ daemonId, key: daemonKey }),
  }),
  z.strictObject({
    ...envelope,
    method: z.literal("daemon.register"),
    params: z.strictObject({ version: z.string().min(1).max(64), os: z.enum(["darwin", "linux"]) }),
  }),
]);
export type Request = z.infer<typeof request>;
export const enrollment = z.strictObject({ daemonId, key: daemonKey });
export type Credentials = z.infer<typeof enrollment>;
export const confirmation = z.strictObject({ daemonId });

export const codes = {
  protocol: -32600,
  invalidToken: -32001,
  identityMismatch: -32002,
  rejectedKey: -32003,
  temporary: -32004,
} as const;
export type Failure = keyof typeof codes;
export const response = z.union([
  z.strictObject({ ...envelope, result: z.union([enrollment, confirmation]) }),
  z.strictObject({
    ...envelope,
    id: envelope.id.nullable(),
    error: z.strictObject({ code: z.literal(Object.values(codes)), message: z.string() }),
  }),
]);
export type Response = z.infer<typeof response>;
export * from "./runtimes";
export * from "./sessions";
export * from "./assistants";
export * from "./models";
export * from "./mcp";
export * from "./debug";
export * from "./projection";
