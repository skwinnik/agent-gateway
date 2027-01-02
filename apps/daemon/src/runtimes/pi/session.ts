/**
 * Adapted from wenzewoo/pi-acp v0.3.6 acp/{session,history,translate}.ts.
 * Apache-2.0. See LICENSE and NOTICE. Modified to use private Pi session
 * entries, a single cancellable stream and text-only replay with no tools.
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
    entries
      .slice(1)
      .some(
        (e) =>
          e.type !== "compaction" &&
          (e.type !== "message" || !["user", "assistant"].includes(e.message.role)),
      )
  )
    throw RequestError.internalError();
  return SessionManager.inMemory(cwd, undefined, entries);
}

type Notify = (id: string, update: SessionUpdate) => Promise<void>;
export type PiSession = Awaited<ReturnType<typeof openSession>>;
export async function openSession(
  { cwd, systemPrompt }: NewSessionRequest,
  previous: string | undefined,
  notify: Notify,
) {
  const system = systemText(systemPrompt);
  const { directory, workspace, settings, channel } = await bootstrap();
  const id = previous ?? randomUUID();
  if (cwd !== workspace || !z.uuidv4().safeParse(id).success || !privateEntry(directory, true))
    throw RequestError.invalidParams();
  const path = join(directory, id + ".json");
  // Use only the Pi SDK's session and model APIs. No CLI resource loader,
  // extension registry, tool loop, slash parser or title generator is created.
  const manager =
    previous !== undefined ? restore(path, cwd, id) : SessionManager.inMemory(cwd, { id });
  const model = provider(settings, channel);
  function save() {
    const temp = join(directory, "." + randomUUID());
    writeFileSync(temp, JSON.stringify([manager.getHeader(), ...manager.getEntries()]), {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
    renameSync(temp, path);
  }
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
    if (!text.trim()) throw RequestError.internalError();
    manager.appendCompaction(text, null, tokens);
    return true;
  }
  async function prompt(text: string, rpcId: string): Promise<StopReason> {
    if (active) throw RequestError.invalidRequest();
    active = new AbortController();
    const { signal } = active;
    try {
      const compacted = await compact(signal, rpcId);
      const input: Message = { role: "user", content: text, timestamp: Date.now() };
      const context = convertToLlm(manager.buildSessionContext().messages);
      const reply = await model.complete(
        system,
        [...context, input],
        signal,
        { rpcId, call: compacted ? 2 : 1, purpose: "assistant" },
        chunk,
      );
      manager.appendMessage(input);
      manager.appendMessage({ ...reply, content: reply.content.filter((b) => b.type === "text") });
      save();
      return reply.stopReason === "length" ? "max_tokens" : "end_turn";
    } catch (error) {
      if (signal.aborted) return "cancelled";
      if (error instanceof RequestError) throw error;
      throw RequestError.internalError();
    } finally {
      active = undefined;
    }
  }
  return { id, replay, prompt, cancel: () => active?.abort() };
}
