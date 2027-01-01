import { expect, test } from "vite-plus/test";
import { modelsReply, modelsRequest } from "./models";
import { assistantsRuntimeRequest, runtimeRequest } from "./runtimes";

const envelope = { jsonrpc: "2.0", id: crypto.randomUUID() };
test("model listing accepts only scoped provider settings", () => {
  const params = {
    auth: { mode: "bearer" },
    key: "secret",
    headers: [],
    baseUrl: "https://example.test/v1",
  };
  const request = { ...envelope, method: "providers.models", params };
  expect(modelsRequest.parse(request)).toEqual(request);
  for (const schema of [runtimeRequest, assistantsRuntimeRequest])
    expect(schema.safeParse(request).success).toBe(false);
  for (const extra of [
    { model: "m" },
    { runtimeId: "pi" },
    { key: null },
    { auth: { mode: "none" } },
    { headers: [{ name: "Authorization", value: "other" }] },
  ])
    expect(modelsRequest.safeParse({ ...request, params: { ...params, ...extra } }).success).toBe(
      false,
    );
});
test("model replies accept only distinct valid IDs or fixed errors", () => {
  for (const result of [{ models: ["team/a", "team/B"] }, { models: [] }])
    expect(modelsReply.safeParse({ ...envelope, result }).success).toBe(true);
  for (const result of [
    { models: ["same", "same"] },
    { models: [""] },
    { models: ["ok"], key: "secret" },
  ])
    expect(modelsReply.safeParse({ ...envelope, result }).success).toBe(false);
  const error = { code: -32011, message: "Model lookup failed.", data: "provider_auth_failed" };
  expect(modelsReply.safeParse({ ...envelope, error }).success).toBe(true);
  expect(
    modelsReply.safeParse({ ...envelope, error: { ...error, message: "upstream" } }).success,
  ).toBe(false);
});
