import {
  maxRuntimeMessage,
  modelId,
  modelsRequest,
  type ModelsFailure,
  type ProviderSettings,
} from "@agent-gateway/protocol";
import { providerBaseUrl, requestHeaders } from "./runtimes/provider";

async function readModels(response: Response, settings: ProviderSettings) {
  if (!response.body) throw Error();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxRuntimeMessage) throw Error();
    chunks.push(chunk);
  }
  const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  if (!Array.isArray(body?.data)) throw Error();
  const secrets = settings.headers.map((h) => h.value);
  if (settings.key) secrets.push(settings.key);
  const ids = new Set<string>();
  for (const entry of body.data) {
    const id = entry?.id;
    if (typeof id !== "string" || !modelId.safeParse(id).success) continue;
    if (secrets.some((secret) => id.includes(secret))) throw Error();
    ids.add(id);
  }
  return { models: [...ids] };
}

export async function dispatchModels(
  input: unknown,
  parent: AbortSignal,
  busy: boolean,
  timeout = 15_000,
) {
  const request = modelsRequest.safeParse(input);
  if (!request.success) return;
  const { id, params } = request.data;
  const envelope = { jsonrpc: "2.0", id };
  function fail(data: ModelsFailure) {
    return JSON.stringify({
      ...envelope,
      error: { code: -32011, message: "Model lookup failed.", data },
    });
  }
  if (busy) return fail("busy");
  const signal = AbortSignal.any([parent, AbortSignal.timeout(timeout)]);
  try {
    signal.throwIfAborted();
    const response = await fetch(providerBaseUrl(params) + "/models", {
      headers: requestHeaders(params),
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return fail(
        response.status === 401 || response.status === 403
          ? "provider_auth_failed"
          : "provider_models_unavailable",
      );
    }
    const result = await readModels(response, params);
    const reply = JSON.stringify({ ...envelope, result });
    if (Buffer.byteLength(reply) > maxRuntimeMessage) return fail("provider_models_unavailable");
    return reply;
  } catch {
    if (parent.aborted) return;
    return fail(signal.aborted ? "timeout" : "provider_models_unavailable");
  }
}
