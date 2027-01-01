import { z } from "zod";
import {
  baseUrl,
  providerAuth,
  headerName,
  headerValue,
  modelId,
  modelsResult,
  daemonId,
  distinctHeaders,
} from "@agent-gateway/protocol";
import { name } from "./contract";

export const providerFailures = {
  provider_not_found: [404, "No provider has that ID."],
  provider_key_not_found: [404, "No key on this provider has that ID."],
  provider_in_use: [409, "Reassign or delete dependent agents first."],
  provider_reentry_required: [
    409,
    "Enter fresh keys and header values before changing the base URL.",
  ],
  provider_key_unavailable: [503, "Restore the matching private providers.key file."],
} as const;

export const modelFailures = {
  provider_auth_failed: [502, "The provider rejected the credentials. Check the key and headers."],
  provider_models_unavailable: [502, "Could not load models from the provider."],
} as const;

const providerId = z.uuidv4(),
  keyId = z.uuidv4();
export const modelSelection = z.strictObject({
  providerId,
  keyId: keyId.nullable(),
  model: modelId,
});
export type ModelSelection = z.infer<typeof modelSelection>;

const secret = headerValue.describe("Write only. Enter a literal value.");
const field = z.strictObject({ name: headerName, value: secret });
const fields = { name, baseUrl, auth: providerAuth };
export const newProvider = z.strictObject({
  ...fields,
  headers: z.array(field).max(16).optional(),
});
export const editProvider = z
  .strictObject({
    ...z.object(fields).partial().shape,
    headers: z
      .array(field.partial({ value: true }))
      .max(16)
      .optional()
      .describe("Replace the list. Omit a value to retain the saved value for that name."),
    replacements: z
      .array(z.strictObject({ keyId, secret }))
      .optional()
      .describe("When changing the endpoint, replace every saved key."),
  })
  .refine((value) => Object.keys(value).length > 0);
export const provider = z
  .strictObject({
    providerId,
    ...fields,
    headers: z.array(z.strictObject({ name: headerName, hasValue: z.literal(true) })),
  })
  .refine(distinctHeaders);
export const newKey = z.strictObject({ name, secret });
export const editKey = newKey.partial().refine((value) => Object.keys(value).length > 0);
export const providerKey = z.strictObject({ providerId, keyId, name, hasValue: z.literal(true) });
export type Provider = z.infer<typeof provider>;
export type ProviderKey = z.infer<typeof providerKey>;
export type NewProvider = z.infer<typeof newProvider>;
export type EditProvider = z.infer<typeof editProvider>;
export type NewKey = z.infer<typeof newKey>;
export type EditKey = z.infer<typeof editKey>;

const lookup = z.strictObject({
  daemonId,
  keyId: keyId
    .nullable()
    .describe("Select a key on this provider, or null for no-key authentication."),
});
export type ModelLookup = z.infer<typeof lookup>;

const providers = "/api/v1/providers";
const byProvider = providers + "/{providerId}";
const keys = byProvider + "/keys";
const byKey = keys + "/{keyId}";
const maxBytes = 128 * 1024;
export const providerResources = {
  listProviders: {
    path: providers,
    method: "GET",
    status: 200,
    summary: "List providers and header names",
    result: z.strictObject({ providers: z.array(provider) }),
  },
  getProvider: {
    path: byProvider,
    method: "GET",
    status: 200,
    summary: "Inspect a provider",
    result: provider,
  },
  createProvider: {
    path: providers,
    method: "POST",
    status: 201,
    summary: "Add a Chat Completions provider",
    input: newProvider,
    maxBytes,
    result: provider,
    example: { name: "Studio", baseUrl: "https://example.org/v1", auth: { mode: "bearer" } },
  },
  updateProvider: {
    path: byProvider,
    method: "PATCH",
    status: 200,
    summary: "Update provider settings and preserve omitted secrets",
    input: editProvider,
    maxBytes,
    result: provider,
    example: { name: "Production" },
  },
  deleteProvider: {
    path: byProvider,
    method: "DELETE",
    status: 204,
    summary: "Remove an unused provider and its keys",
    result: z.void(),
  },
  listProviderModels: {
    path: byProvider + "/models",
    method: "POST",
    status: 200,
    summary: "List models from a provider using the selected daemon and credentials",
    input: lookup,
    result: modelsResult,
    example: { daemonId: "11111111-1111-4111-8111-111111111111", keyId: null },
  },
  listProviderKeys: {
    path: keys,
    method: "GET",
    status: 200,
    summary: "List named keys",
    result: z.strictObject({ keys: z.array(providerKey) }),
  },
  getProviderKey: {
    path: byKey,
    method: "GET",
    status: 200,
    summary: "Inspect key metadata",
    result: providerKey,
  },
  createProviderKey: {
    path: keys,
    method: "POST",
    status: 201,
    summary: "Add a named key",
    input: newKey,
    maxBytes,
    result: providerKey,
    example: { name: "Work", secret: "<new-value>" },
  },
  updateProviderKey: {
    path: byKey,
    method: "PATCH",
    status: 200,
    summary: "Rename or rotate a key in place",
    input: editKey,
    maxBytes,
    result: providerKey,
    example: { name: "Personal" },
  },
  deleteProviderKey: {
    path: byKey,
    method: "DELETE",
    status: 204,
    summary: "Remove an unused key",
    result: z.void(),
  },
} as const;
