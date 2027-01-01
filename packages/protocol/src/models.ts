import { z } from "zod";
import { modelId, providerSettings } from "./assistants";

const envelope = { jsonrpc: z.literal("2.0"), id: z.uuidv4() };
export const modelsRequest = z.strictObject({
  ...envelope,
  method: z.literal("providers.models"),
  params: providerSettings,
});
export const modelsResult = z.strictObject({
  models: z.array(modelId).refine((ids) => new Set(ids).size === ids.length),
});
export type ModelsResult = z.infer<typeof modelsResult>;
export const modelsFailure = z.enum([
  "provider_auth_failed",
  "provider_models_unavailable",
  "timeout",
  "busy",
  "invalid_request",
]);
export type ModelsFailure = z.infer<typeof modelsFailure>;
export const modelsReply = z.union([
  z.strictObject({ ...envelope, result: modelsResult }),
  z.strictObject({
    ...envelope,
    error: z.strictObject({
      code: z.literal(-32011),
      message: z.literal("Model lookup failed."),
      data: modelsFailure,
    }),
  }),
]);
