import { Socket } from "node:net";
import { isAbsolute } from "node:path";
import { RequestError } from "@agentclientprotocol/sdk";
import { authHeader, piSettings, type PiSettings } from "@agent-gateway/protocol";
import { normalizeContext, type Message, type Model } from "@earendil-works/pi-ai";
import { stream } from "@earendil-works/pi-ai/api/openai-completions";
import { z } from "zod";

const setup = z.strictObject({
  directory: z.string().refine(isAbsolute),
  workspace: z.string().refine(isAbsolute),
  settings: piSettings,
});

export async function bootstrap() {
  const pipe = new Socket({ fd: 3, readable: true, writable: false });
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of pipe) {
    if ((size += chunk.length) > 65536) throw RequestError.invalidParams();
    chunks.push(chunk);
  }
  return setup.parse(JSON.parse(Buffer.concat(chunks).toString()));
}

// Construct the final headers at the HTTP boundary. SDK defaults (including
// ambient OpenAI credentials) must never be merged into this request.
function requestHeaders(settings: PiSettings) {
  const headers = new Headers({ "Content-Type": "application/json" });
  const { auth, key } = settings;
  const name = authHeader(auth);
  if (name && key !== null) {
    const prefix =
      auth.mode === "bearer" ? "Bearer " : auth.mode === "custom" ? (auth.prefix ?? "") : "";
    headers.set(name, prefix + key);
  }
  for (const field of settings.headers) headers.set(field.name, field.value);
  return headers;
}

export function provider(settings: PiSettings) {
  const model: Model<"openai-completions"> = {
    id: settings.model,
    name: settings.model,
    api: "openai-completions",
    provider: "gateway",
    baseUrl: settings.baseUrl.replace(/\/+$/, ""),
    input: ["text"],
    reasoning: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 8192,
    compat: { supportsDeveloperRole: false, supportsStore: false },
  };
  async function complete(
    systemPrompt: string,
    messages: Message[],
    signal: AbortSignal,
    emit?: (delta: string) => Promise<void>,
  ) {
    let denied = false;
    const events = stream(model, normalizeContext({ systemPrompt, messages }), {
      signal,
      maxRetries: 0,
      apiKey: "unused",
      cacheRetention: "none",
      fetch: async (_url, init) => {
        const response = await fetch(model.baseUrl + "/chat/completions", {
          method: "POST",
          headers: requestHeaders(settings),
          body: init?.body,
          redirect: "error",
          signal: init?.signal ?? signal,
        });
        if (!response.ok) {
          denied = response.status === 401 || response.status === 403;
          await response.body?.cancel();
          throw Error("Provider refused the request");
        }
        return response;
      },
    });
    for await (const event of events) {
      if (event.type === "text_delta" && event.delta) await emit?.(event.delta);
      if (event.type === "error") {
        if (denied) throw RequestError.authRequired();
        throw RequestError.internalError();
      }
    }
    const result = await events.result();
    if (result.stopReason === "error" || result.stopReason === "aborted")
      throw RequestError.internalError();
    return result;
  }
  return { complete, contextWindow: model.contextWindow };
}
