import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { launch } from "./process";
import {
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type InitializeRequest,
} from "@agentclientprotocol/sdk";
import { RuntimeError, type InstructionModes, type Check } from "@agent-gateway/protocol";
import type { Launch } from "./builtin";
import { z } from "zod";
import { version } from "../../package.json";
import type { Host } from "../local";

const maxOutput = 1024 * 1024;
const envelope = { jsonrpc: z.literal("2.0"), id: z.literal(1) };
const promptCapabilities = z
  .object({
    systemPrompt: z
      .object({ mode: z.object({ override: z.looseObject({}).nullish() }).nullish() })
      .nullish(),
  })
  .nullish();
export function supportedInstructions(
  session: z.infer<typeof promptCapabilities>,
): InstructionModes {
  if (session?.systemPrompt == null) return [];
  return session.systemPrompt.mode?.override != null ? ["append", "replace"] : ["append"];
}
const result = z.object({
  protocolVersion: z.int(),
  agentInfo: z.object({ name: z.string(), version: z.string() }).nullish(),
  authMethods: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  agentCapabilities: z
    .object({
      loadSession: z.boolean().optional(),
      sessionCapabilities: promptCapabilities,
      promptCapabilities: z
        .object({
          image: z.boolean().optional(),
          audio: z.boolean().optional(),
          embeddedContext: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
});
const reply = z.union([
  z.strictObject({ ...envelope, result }),
  z.strictObject({ ...envelope, error: z.object({ code: z.int(), message: z.string() }) }),
]);

function project(value: unknown, definition: Launch): Check {
  const response = reply.parse(value);
  if ("error" in response)
    throw new RuntimeError(response.error.code === -32000 ? "auth_required" : "protocol_error");
  const { protocolVersion, agentInfo, agentCapabilities } = response.result;
  if (protocolVersion !== 1) throw new RuntimeError("incompatible_version");
  const settings =
    "builtin" in definition
      ? []
      : [...(definition.args ?? []), ...Object.values(definition.env ?? {})];
  const inherited = Object.values(process.env);
  function safe(text?: string) {
    if (
      !text ||
      text.length > 128 ||
      /[\p{Cc}\p{Cf}]/u.test(text) ||
      settings.some((value) => value && text.includes(value)) ||
      inherited.some((v) => v && (v === text || (v.length >= 4 && text.includes(v))))
    )
      return;
    return text;
  }
  const capabilities: Check["capabilities"] = [];
  if (agentCapabilities?.loadSession) capabilities.push("loadSession");
  for (const key of ["image", "audio", "embeddedContext"] as const)
    if (agentCapabilities?.promptCapabilities?.[key]) capabilities.push(key);
  return {
    protocolVersion,
    name: safe(agentInfo?.name),
    version: safe(agentInfo?.version),
    capabilities,
    instructionModes: supportedInstructions(agentCapabilities?.sessionCapabilities),
  };
}

async function initialize(child: ChildProcessWithoutNullStreams, signal: AbortSignal) {
  let bytes = 0;
  const stop = new AbortController();
  const fail = (code: "launch_failed" | "output_limit" | "protocol_error") =>
    stop.abort(new RuntimeError(code));
  child.once("error", () => fail("launch_failed"));
  child.stdin.on("error", () => fail("protocol_error"));
  child.stderr.on("error", () => fail("protocol_error"));
  child.stderr.on("data", (chunk: Buffer) => {
    if ((bytes += chunk.length) > maxOutput) fail("output_limit");
  });
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      const chunks: Buffer[] = [];
      let ended = false;
      child.stdout.on("error", () => fail("protocol_error"));
      child.stdout.on("end", () => {
        if (!ended) fail("protocol_error");
      });
      child.stdout.on("data", (chunk: Buffer) => {
        if ((bytes += chunk.length) > maxOutput) {
          fail("output_limit");
          return;
        }
        if (ended) return;
        const newline = chunk.indexOf(10);
        if (newline < 0) {
          chunks.push(chunk);
          return;
        }
        ended = true;
        const line = Buffer.concat([...chunks, chunk.subarray(0, newline + 1)]);
        try {
          new TextDecoder("utf8", { fatal: true }).decode(line);
          controller.enqueue(line);
          controller.close();
        } catch {
          fail("protocol_error");
        }
      });
    },
  });
  // The SDK may try to answer malformed input. Permit only our initial write.
  let sent = false;
  const output = new WritableStream<Uint8Array>({
    write(chunk) {
      if (sent) {
        fail("protocol_error");
        return;
      }
      sent = true;
      child.stdin.write(chunk);
    },
  });
  const stream = ndJsonStream(output, input, { maxMessageBytes: maxOutput });
  const params: InitializeRequest = {
    protocolVersion: PROTOCOL_VERSION,
    clientInfo: { name: "agent-gateway-daemon", version },
    clientCapabilities: {},
  };
  const cancelled = AbortSignal.any([signal, stop.signal]);
  const reader = stream.readable.getReader();
  const writer = stream.writable.getWriter();
  const abort = () => {
    void reader.cancel();
  };
  cancelled.addEventListener("abort", abort, { once: true });
  try {
    cancelled.throwIfAborted();
    await writer.write({ ...envelopeValue, method: methods.agent.initialize, params });
    const message = await reader.read();
    cancelled.throwIfAborted();
    return message.value;
  } finally {
    cancelled.removeEventListener("abort", abort);
    writer.releaseLock();
    reader.releaseLock();
  }
}
const envelopeValue = { jsonrpc: "2.0", id: 1 } as const;

export async function check(host: Host, definition: Launch, signal: AbortSignal): Promise<Check> {
  signal.throwIfAborted();
  const cwd = mkdtempSync(join(host.dir, "check-"));
  try {
    const { child, close } = launch(host, definition, cwd);
    try {
      return project(await initialize(child, signal), definition);
    } catch (error) {
      if (signal.aborted)
        throw new RuntimeError(signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled");
      if (error instanceof RuntimeError) throw error;
      throw new RuntimeError("protocol_error");
    } finally {
      await close();
    }
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError("launch_failed");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
