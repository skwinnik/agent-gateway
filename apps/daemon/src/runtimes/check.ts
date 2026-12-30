import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type InitializeRequest,
} from "@agentclientprotocol/sdk";
import { RuntimeError, type Definition, type Check } from "@agent-gateway/protocol";
import { z } from "zod";
import { version } from "../../package.json";
import type { Host } from "../local";
import { searchPath } from "./discovery";

const maxOutput = 1024 * 1024;
const envelope = { jsonrpc: z.literal("2.0"), id: z.literal(1) };
const result = z.object({
  protocolVersion: z.int(),
  agentInfo: z.object({ name: z.string(), version: z.string() }).nullish(),
  authMethods: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  agentCapabilities: z
    .object({
      loadSession: z.boolean().optional(),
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

function project(value: unknown, definition: Definition): Check {
  const response = reply.parse(value);
  if ("error" in response)
    throw new RuntimeError(response.error.code === -32000 ? "auth_required" : "protocol_error");
  const { protocolVersion, agentInfo, agentCapabilities } = response.result;
  if (protocolVersion !== 1) throw new RuntimeError("incompatible_version");
  const settings = [...(definition.args ?? []), ...Object.values(definition.env ?? {})];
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

async function closeGroup(child: ChildProcessWithoutNullStreams, exited: Promise<void>) {
  child.stdin.end();
  const pid = child.pid;
  if (pid) {
    const group = (signal: NodeJS.Signals | 0) => {
      try {
        process.kill(-pid, signal);
        return true;
      } catch {
        return false;
      }
    };
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      for (let i = 0; i < 10 && group(0); i++) await delay(15);
      if (!group(signal)) break;
    }
  }
  child.stdin.destroy();
  child.stdout.destroy();
  child.stderr.destroy();
  if (pid) await exited;
}

export async function check(
  host: Host,
  definition: Definition,
  signal: AbortSignal,
): Promise<Check> {
  signal.throwIfAborted();
  const cwd = mkdtempSync(join(host.dir, "check-"));
  try {
    const child = spawn(definition.command, definition.args ?? [], {
      cwd,
      detached: true,
      shell: false,
      stdio: "pipe",
      env: { ...process.env, HOME: host.home, PATH: searchPath(host).join(":"), ...definition.env },
    });
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    try {
      return project(await initialize(child, signal), definition);
    } catch (error) {
      if (signal.aborted)
        throw new RuntimeError(signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled");
      if (error instanceof RuntimeError) throw error;
      throw new RuntimeError("protocol_error");
    } finally {
      await closeGroup(child, exited);
    }
  } catch (error) {
    if (error instanceof RuntimeError) throw error;
    throw new RuntimeError("launch_failed");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
