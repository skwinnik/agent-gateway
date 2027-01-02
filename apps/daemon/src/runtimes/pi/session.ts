/**
 * Adapted from wenzewoo/pi-acp v0.3.6 acp/{session,history,translate}.ts.
 * Apache-2.0. See LICENSE and NOTICE. Modified to use private Pi session
 * entries, cancellable Gateway tool calls and text-only replay.
 */
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  RequestError,
  type NewSessionRequest,
  type SessionUpdate,
  type StopReason,
  type SystemPrompt,
} from "@agentclientprotocol/sdk";
import { type Message } from "@earendil-works/pi-ai";
import {
  CURRENT_SESSION_VERSION,
  SessionManager,
  convertToLlm,
  calculateContextTokens,
  estimateTokens,
  getLastAssistantUsage,
  DEFAULT_COMPACTION_SETTINGS,
  shouldCompact,
  type FileEntry,
} from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import { bootstrap, provider } from "./provider";

import { connectTools, invoke } from "./tools";
import { mcpLimits, sessionLimits } from "@agent-gateway/protocol";
const rounds = 8;
const defaultPrompt = "You are a helpful assistant.";
function systemText(prompt?: SystemPrompt | null) {
  if (!prompt) return defaultPrompt;
  if (!prompt.content.length || !["append", "override"].includes(prompt.mode))
    throw RequestError.invalidParams();
  const text = prompt.content
    .map((block) => {
      if (block.type !== "text") throw RequestError.invalidParams();
      return block.text;
    })
    .join("\n");
  return prompt.mode === "override" ? text : defaultPrompt + "\n\n" + text;
}

function privateEntry(path: string, directory = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (
    stat.uid !== process.getuid?.() ||
    stat.mode & 0o077 ||
    (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
  )
    throw RequestError.internalError();
  return true;
}

// A snapshot can end at a completed tool group, never partway through it.
// Only ordinary user input starts another completion after recovery.
function coherent(entries: FileEntry[]) {
  const expected: { id: string; name: string }[] = [];
  for (const entry of entries) {
    if (entry.type === "message" && entry.message.role === "toolResult") {
      const next = expected.shift(),
        result = entry.message;
      if (
        !next ||
        next.id !== result.toolCallId ||
        next.name !== result.toolName ||
        result.content.some((c) => c.type !== "text")
      )
        return false;
      continue;
    }
    if (expected.length) return false;
    if (entry.type === "compaction") continue;
    if (entry.type !== "message") return false;
    if (entry.message.role === "user") continue;
    if (entry.message.role !== "assistant") return false;
    const ids = new Set<string>();
    for (const block of entry.message.content) {
      if (block.type === "text") continue;
      if (block.type !== "toolCall" || !block.id || ids.has(block.id)) return false;
      ids.add(block.id);
      expected.push(block);
    }
  }
  return !expected.length;
}

function restore(path: string, cwd: string, id: string) {
  if (!privateEntry(path)) throw RequestError.sessionNotFound(id);
  const entries: FileEntry[] = JSON.parse(readFileSync(path, "utf8"));
  const header = entries[0];
  if (
    !Array.isArray(entries) ||
    header?.type !== "session" ||
    header.version !== CURRENT_SESSION_VERSION ||
    header.id !== id ||
    header.cwd !== cwd ||
    !coherent(entries.slice(1))
  )
    throw RequestError.internalError();
  return SessionManager.inMemory(cwd, undefined, entries);
}

type Notify = (id: string, update: SessionUpdate) => Promise<void>;
export type PiSession = Awaited<ReturnType<typeof openSession>>;
export async function openSession(
  { cwd, systemPrompt, mcpServers }: NewSessionRequest,
  previous: string | undefined,
  notify: Notify,
) {
  const system = systemText(systemPrompt);
  const { directory, workspace, settings, channel, debug } = await bootstrap();
  const id = previous ?? randomUUID();
  if (cwd !== workspace || !z.uuidv4().safeParse(id).success || !privateEntry(directory, true))
    throw RequestError.invalidParams();
  const path = join(directory, id + ".json");
  // Use only the Pi SDK's session and model APIs. No CLI resource loader,
  // extension registry, tool loop, slash parser or title generator is created.
  const manager =
    previous !== undefined ? restore(path, cwd, id) : SessionManager.inMemory(cwd, { id });
  const model = provider(settings, debug);
  function save() {
    const temp = join(directory, "." + randomUUID());
    writeFileSync(temp, JSON.stringify([manager.getHeader(), ...manager.getEntries()]), {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
    renameSync(temp, path);
  }
  const adapter = await connectTools(mcpServers, channel);
  if (!previous) save();
  let active: AbortController | undefined;
  const chunk = (text: string, user = false) =>
    notify(id, {
      sessionUpdate: user ? "user_message_chunk" : "agent_message_chunk",
      content: { type: "text", text },
    });
  async function replay() {
    for (const entry of manager.getBranch()) {
      if (entry.type !== "message") continue;
      const { role } = entry.message;
      if (role !== "user" && role !== "assistant") continue;
      const { content } = entry.message;
      if (typeof content === "string") await chunk(content, true);
      else
        for (const block of content)
          if (block.type === "text" && block.text) await chunk(block.text, role === "user");
    }
  }
  async function compact(signal: AbortSignal, rpcId: string) {
    const messages = manager.buildSessionContext().messages;
    const usage = getLastAssistantUsage(manager.getBranch());
    const tokens = Math.max(
      usage ? calculateContextTokens(usage) : 0,
      messages.reduce((total, m) => total + estimateTokens(m), 0),
    );
    if (!shouldCompact(tokens, model.contextWindow, DEFAULT_COMPACTION_SETTINGS)) return;
    const summary = await model.complete(
      "Summarize this conversation for continuation. Preserve user requests, decisions and outstanding work.",
      convertToLlm(messages),
      signal,
      { rpcId, call: 1, purpose: "compaction" },
    );
    const text = summary.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    if (!text.trim() || summary.content.some((b) => b.type === "toolCall"))
      throw RequestError.internalError();
    manager.appendCompaction(text, null, tokens);
    return true;
  }
  async function prompt(text: string, rpcId: string): Promise<StopReason> {
    if (active) throw RequestError.invalidRequest();
    active = new AbortController();
    const signal = AbortSignal.any([active.signal, AbortSignal.timeout(sessionLimits.turn)]);
    try {
      const compacted = await compact(signal, rpcId);
      const input: Message = { role: "user", content: text, timestamp: Date.now() };
      const context = convertToLlm(manager.buildSessionContext().messages);
      const pending: Message[] = [input];
      const seen = new Set<string>();
      let bytes = 0;
      function budget(data: unknown) {
        bytes += Buffer.byteLength(JSON.stringify(data));
        if (bytes > sessionLimits.output) throw RequestError.internalError();
      }
      function commit() {
        for (const m of pending) manager.appendMessage(m);
        pending.length = 0;
        save();
      }
      for (let round = 0; round < rounds; round++) {
        const messageId = randomUUID();
        const reply = await model.complete(
          system,
          [...context, ...pending],
          signal,
          { rpcId, call: round + (compacted ? 2 : 1), purpose: "assistant" },
          (text) =>
            notify(id, {
              sessionUpdate: "agent_message_chunk",
              messageId,
              content: { type: "text", text },
            }),
          adapter?.tools,
        );
        signal.throwIfAborted();
        budget(reply);
        const calls = reply.content.filter((c) => c.type === "toolCall");
        if (!adapter || !calls.length || reply.stopReason === "length") {
          pending.push({ ...reply, content: reply.content.filter((b) => b.type === "text") });
          commit();
          return reply.stopReason === "length" ? "max_tokens" : "end_turn";
        }
        // Validate the entire batch before performing the first side effect.
        for (const call of calls) {
          if (
            !/^[a-zA-Z0-9_-]{1,256}$/.test(call.id) ||
            seen.has(call.id) ||
            seen.size >= mcpLimits.calls ||
            !/^[a-zA-Z0-9_-]{1,64}$/.test(call.name)
          )
            throw RequestError.invalidParams();
          seen.add(call.id);
        }
        pending.push({
          ...reply,
          content: reply.content.filter((b) => b.type === "text" || b.type === "toolCall"),
        });
        for (const call of calls) {
          signal.throwIfAborted();
          // Correlate ACP activity with the Gateway's authoritative result.
          const progressId = randomUUID(),
            toolCallId = "gateway-mcp:m:" + progressId;
          await notify(id, {
            sessionUpdate: "tool_call",
            toolCallId,
            title: "MCP",
            kind: "other",
            status: "in_progress",
          });
          const result = await invoke(adapter, call, signal, progressId);
          await notify(id, {
            sessionUpdate: "tool_call_update",
            toolCallId,
            status: result.isError || signal.aborted ? "failed" : "completed",
          });
          budget(result);
          pending.push(result);
          signal.throwIfAborted();
        }
        context.push(...pending);
        commit();
      }
      return "max_turn_requests";
    } catch (error) {
      if (signal.aborted) return "cancelled";
      if (error instanceof RequestError) throw error;
      throw RequestError.internalError();
    } finally {
      active = undefined;
    }
  }
  return {
    id,
    replay,
    prompt,
    cancel: () => active?.abort(),
    close() {
      active?.abort();
      return adapter?.client.close();
    },
  };
}
