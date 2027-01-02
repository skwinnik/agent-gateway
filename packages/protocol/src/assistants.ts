import { z } from "zod";

export const assistantsProtocol = "agent-gateway.v1.sessions.assistants";
export const modelsProtocol = "agent-gateway.v1.sessions.assistants.models";
export const mcpProtocol = "agent-gateway.v1.sessions.assistants.models.mcp";
export const debugProtocol = "agent-gateway.v1.sessions.assistants.models.debug";
export const supportsDebug = (protocol: string) =>
  protocol === debugProtocol || protocol === mcpProtocol;
export const supportsModels = (protocol: string) =>
  protocol === modelsProtocol || supportsDebug(protocol);
export const supportsAssistants = (protocol: string) =>
  protocol === assistantsProtocol || supportsModels(protocol);
export const piId = "builtin:pi";
export const instructionModes = z.union([
  z.tuple([]),
  z.tuple([z.literal("append")]),
  z.tuple([z.literal("append"), z.literal("replace")]),
]);
export type InstructionModes = z.infer<typeof instructionModes>;
export const instructions = z.strictObject({
  mode: z.enum(["append", "replace"]),
  text: z
    .string()
    .max(16384)
    .regex(/^(?![\s\S]*\0)(?=[\s\S]*[^\s\p{Cc}])/u),
});
export type Instructions = z.infer<typeof instructions>;

export const baseUrl = z
  .string()
  .max(2048)
  .refine((value) => {
    if (!/^https?:\/\/[^/]/i.test(value) || /[\s?#\\\p{Cc}]/u.test(value) || !URL.canParse(value))
      return false;
    return !value.split("/")[2].includes("@");
  });
export const modelId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\s\p{Cc}\p{Cf}]+$/u);
export const headerName = z
  .string()
  .max(128)
  .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/)
  .refine(
    (name) =>
      !/^(?:host|content-length|content-type|connection|transfer-encoding|upgrade|expect|trailer|te|keep-alive|proxy-connection|accept-encoding|forwarded|x-forwarded-.*|x-http-method-override|__proto__)$/i.test(
        name,
      ),
  );
export const headerValue = z
  .string()
  .max(4096)
  .regex(/^[!-~](?:[ -~]*[!-~])?$/);
export const providerAuth = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("none") }),
  z.strictObject({ mode: z.literal("bearer") }),
  z.strictObject({ mode: z.literal("api-key") }),
  z.strictObject({
    mode: z.literal("custom"),
    name: headerName,
    prefix: z
      .string()
      .max(128)
      .regex(/^(?:[!-~][ -~]*)?$/)
      .optional(),
  }),
]);
export type ProviderAuth = z.infer<typeof providerAuth>;
export function authHeader(auth: ProviderAuth) {
  switch (auth.mode) {
    case "bearer":
      return "Authorization";
    case "api-key":
      return "X-API-Key";
    case "custom":
      return auth.name;
    case "none":
      return undefined;
  }
}
export function distinctHeaders({
  auth,
  headers,
}: {
  auth: ProviderAuth;
  headers: { name: string }[];
}) {
  const names = headers.map(({ name }) => name.toLowerCase());
  const generated = authHeader(auth);
  if (generated) names.push(generated.toLowerCase());
  return new Set(names).size === names.length;
}

export const providerSettings = z
  .strictObject({
    baseUrl,
    auth: providerAuth,
    key: headerValue.nullable(),
    headers: z.array(z.strictObject({ name: headerName, value: headerValue })).max(16),
  })
  .refine(distinctHeaders)
  .refine((settings) => (settings.auth.mode === "none") === (settings.key === null))
  .refine((settings) => new TextEncoder().encode(JSON.stringify(settings)).length <= 32 * 1024);
export type ProviderSettings = z.infer<typeof providerSettings>;

export const piSettings = providerSettings.safeExtend({
  version: z.string().regex(/^[0-9a-f]{64}$/),
  model: modelId,
});
export type PiSettings = z.infer<typeof piSettings>;
