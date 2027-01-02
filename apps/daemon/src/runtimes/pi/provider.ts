import { diagnostics, childChannel, type Channel } from "./channel";
import { Socket } from "node:net";
import { isAbsolute } from "node:path";
import { RequestError } from "@agentclientprotocol/sdk";
import { providerBaseUrl, requestHeaders } from "../provider";
import {
  debugDelta,
  DebugFilter,
  debugRequest,
  providerSecrets,
  type DebugData,
  type DebugRecord,
  piSettings,
  type PiSettings,
} from "@agent-gateway/protocol";
import { normalizeContext, type Message, type Model, type Tool } from "@earendil-works/pi-ai";
import { stream } from "@earendil-works/pi-ai/api/openai-completions";
import { z } from "zod";

import { channel } from "../../sessions/descriptor";
const setup = z.strictObject({
  directory: z.string().refine(isAbsolute),
  workspace: z.string().refine(isAbsolute),
  settings: piSettings,
  channel: channel.optional(),
  diagnostics: diagnostics.optional(),
});

export async function bootstrap() {
  const pipe = new Socket({ fd: 3, readable: true, writable: false });
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of pipe) {
    if ((size += chunk.length) > 65536) throw RequestError.invalidParams();
    chunks.push(chunk);
  }
  const config = setup.parse(JSON.parse(Buffer.concat(chunks).toString()));
  let debug: Channel | undefined;
  if (config.diagnostics) {
    try {
      debug = childChannel(config.diagnostics);
    } catch {
      /* Optional pipe unavailable. */
    }
  }
  return { ...config, debug };
}

export function provider(settings: PiSettings, channel?: Channel) {
  const model: Model<"openai-completions"> = {
    id: settings.model,
    name: settings.model,
    api: "openai-completions",
    provider: "gateway",
    baseUrl: providerBaseUrl(settings),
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
    identity: { rpcId: string; call: number; purpose: "assistant" | "compaction" },
    emit?: (delta: string) => Promise<void>,
    tools?: Tool[],
  ) {
    signal.throwIfAborted();
    let denied = false;
    let start = performance.now();
    let generation: string | null | undefined;
    function observe(phase: DebugRecord["phase"], data: DebugData) {
      if (!channel?.generation) return;
      channel.publish({
        ...identity,
        operation: "chat/completions",
        initiator: "daemon",
        at: Date.now(),
        elapsedMs: performance.now() - start,
        phase,
        direction: phase === "request" ? "out" : "in",
        data: { ...data, ...(generation !== channel.generation && { partial: true }) },
      });
    }
    let httpStatus: number | undefined, firstContentMs: number | undefined;
    let filter: DebugFilter | undefined;
    let pending = "",
      decoder = new TextDecoder();
    const reset = () => {
      pending = "";
      firstContentMs = undefined;
      decoder = new TextDecoder();
      filter = undefined;
    };
    const detach = channel?.onChange(reset);
    function inspect(bytes: Uint8Array) {
      if (!channel?.generation) return;
      try {
        pending += decoder.decode(bytes, { stream: true });
        const records = pending.split(/\r?\n\r?\n/);
        pending = records.pop()!;
        for (const record of records) {
          const value = record
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");
          if (!value || value === "[DONE]") continue;
          try {
            const data = debugDelta(
              JSON.parse(value),
              (filter ??= new DebugFilter(providerSecrets(settings))),
            );
            if (data.delta && firstContentMs === undefined && generation === channel.generation) {
              firstContentMs = performance.now() - start;
              data.firstContentMs = firstContentMs;
            }
            observe("chunk", data);
          } catch {
            observe("gap", { omitted: true });
          }
        }
        if (pending.length > 524288) {
          reset();
          observe("gap", { omitted: true });
        }
      } catch {
        reset();
      }
    }
    try {
      const events = stream(model, normalizeContext({ systemPrompt, messages, tools }), {
        signal,
        maxRetries: 0,
        apiKey: "unused",
        cacheRetention: "none",
        fetch: async (_url, init) => {
          start = performance.now();
          generation = channel?.generation;
          if (generation)
            observe(
              "request",
              debugRequest(init?.body, new DebugFilter(providerSecrets(settings))),
            );
          const response = await fetch(model.baseUrl + "/chat/completions", {
            method: "POST",
            headers: requestHeaders(settings),
            body: init?.body,
            redirect: "error",
            signal: init?.signal ?? signal,
          });
          httpStatus = response.status;
          observe("response", { httpStatus });
          if (!response.ok) {
            denied = response.status === 401 || response.status === 403;
            await response.body?.cancel();
            throw Error("Provider refused the request");
          }
          if (!channel || !response.body) return response;
          const body = response.body.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              transform(chunk, controller) {
                inspect(chunk);
                controller.enqueue(chunk);
              },
            }),
          );
          return new Response(body, { status: response.status, headers: response.headers });
        },
      });
      for await (const event of events) {
        signal.throwIfAborted();
        if (event.type === "text_delta" && event.delta) await emit?.(event.delta);
        if (event.type === "error") {
          if (denied) throw RequestError.authRequired();
          throw RequestError.internalError();
        }
      }
      const result = await events.result();
      if (result.stopReason === "error" || result.stopReason === "aborted")
        throw RequestError.internalError();
      observe("end", {
        httpStatus,
        outcome: "completed",
        reason: result.stopReason,
        firstContentMs,
      });
      return result;
    } catch (error) {
      observe("error", {
        httpStatus,
        firstContentMs,
        outcome: signal.aborted
          ? "cancelled"
          : denied
            ? "auth_required"
            : httpStatus && httpStatus >= 400
              ? "rejected"
              : "transport_failure",
        omitted: !!httpStatus && httpStatus >= 400,
      });
      throw error;
    } finally {
      detach?.();
    }
  }
  return { complete, contextWindow: model.contextWindow };
}
