import { randomUUID } from "node:crypto";
import {
  RequestError,
  type SessionNotification,
  type ToolCallUpdate,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
} from "@agentclientprotocol/sdk";
import {
  sessionLimits,
  permission,
  tool,
  stopReason,
  type Progress,
  type Steer,
} from "@agent-gateway/protocol";
import { denied, failure } from "./client";
import type { Prepared } from "./pool";

function details(call: ToolCallUpdate) {
  const { toolCallId, title, kind, status, locations, rawInput } = call;
  const paths = locations?.map((l) => l.path) ?? [];
  let command: unknown;
  if (typeof rawInput === "string" && kind === "execute") command = rawInput;
  if (rawInput && typeof rawInput === "object") {
    const data = rawInput as Record<string, unknown>;
    command = data.command ?? data.cmd;
    if (Array.isArray(command) && command.every((v) => typeof v === "string"))
      command = JSON.stringify(command);
    for (const key of [
      "path",
      "file",
      "filePath",
      "file_path",
      "cwd",
      "workdir",
      "directory",
      "paths",
    ]) {
      const value = data[key];
      if (value === undefined) continue;
      if (typeof value === "string") paths.push(value);
      else if (Array.isArray(value) && value.every((v) => typeof v === "string"))
        paths.push(...value);
      else return;
    }
    if (data.args !== undefined) {
      if (
        !Array.isArray(data.args) ||
        !data.args.every((v) => typeof v === "string") ||
        typeof command !== "string"
      )
        return;
      command = JSON.stringify([command, ...data.args]);
    }
  }
  return tool.safeParse({
    toolCallId,
    ...(title != null && { title }),
    ...(kind != null && { kind }),
    ...(status != null && { status }),
    ...(command !== undefined && { command }),
    ...((locations || paths.length) && { paths }),
  }).data;
}

export class Prompt {
  private pending = new Map<string, (option?: string) => boolean>();
  private stopping = false;
  private closed = false;
  private timer?: NodeJS.Timeout;
  private flushTimer?: NodeJS.Timeout;
  private batch?: Extract<Progress, { kind: "text" }>;
  private tools = new Map<string, ReturnType<typeof details>>();
  private withheld = new Set<string>();
  private secrets: string[];
  constructor(
    private prepared: Prepared,
    private emit: (event: Progress) => void,
    private limits = sessionLimits,
  ) {
    const definition =
      "builtin" in prepared.definition ? { env: undefined, args: undefined } : prepared.definition;
    this.secrets = [
      ...(prepared.adapter?.descriptor.env.map((field) => field.value) ?? []),
      ...Object.values(definition.env ?? {}),
      ...(definition.args ?? []),
      ...Object.entries(process.env)
        .filter(([key]) => /token|secret|password|credential|api_key/i.test(key))
        .map(([, v]) => v ?? ""),
    ].filter((v) => v.length >= 4);
  }
  private safe(value: unknown) {
    const encoded = JSON.stringify(value);
    return (
      Buffer.byteLength(encoded) < sessionLimits.frame - 4096 &&
      !this.secrets.some((s) => encoded.includes(JSON.stringify(s).slice(1, -1))) &&
      !/(?:\b(?:dk|st)_[\w-]{43}|bearer\s+\S+|(?:password|api[_-]?key|token|secret)\s*[=:]\s*\S+)/i.test(
        encoded,
      )
    );
  }
  private flush() {
    clearTimeout(this.flushTimer);
    if (this.batch) {
      const event = this.batch;
      this.batch = undefined;
      this.emit(event);
    }
  }
  private update({ sessionId, update }: SessionNotification) {
    if (this.closed || sessionId !== this.prepared.binding.sessionId) return;
    if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
      const messageId = update.messageId ?? undefined;
      if (messageId && (messageId.length > 2048 || !this.safe(messageId))) return;
      let text = update.content.text;
      while (text) {
        if (
          this.batch &&
          (this.batch.messageId !== messageId || this.batch.text.length + text.length > 16384)
        )
          this.flush();
        let length = 16384;
        if (/[\uD800-\uDBFF]/.test(text[length - 1] ?? "")) length--;
        if (!this.batch) {
          this.batch = { kind: "text", messageId, text: "" };
          this.flushTimer = setTimeout(() => this.flush(), 20);
        }
        this.batch.text += text.slice(0, length);
        text = text.slice(length);
      }
    } else if (
      update.sessionUpdate === "tool_call" ||
      update.sessionUpdate === "tool_call_update"
    ) {
      this.flush();
      const data = details(update);
      if (!data || !this.safe(data)) {
        // Never allow a later sparse request to inherit a stale, safer description.
        this.withheld.add(update.toolCallId);
        return;
      }
      this.tools.set(data.toolCallId, { ...this.tools.get(data.toolCallId), ...data });
      this.emit({ kind: "tool", tool: data });
    }
  }
  private async request({
    sessionId,
    toolCall,
    options,
  }: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    if (
      this.closed ||
      this.stopping ||
      sessionId !== this.prepared.binding.sessionId ||
      this.pending.size >= 32
    )
      return denied;
    this.flush();
    const info = details(toolCall);
    if (!info || this.withheld.has(toolCall.toolCallId)) return denied;
    const permissionId = randomUUID(),
      expiresAt = Date.now() + this.limits.choice;
    const review = permission.safeParse({
      permissionId,
      expiresAt,
      tool: { ...this.tools.get(toolCall.toolCallId), ...info },
      options: options.map(({ optionId, name, kind }) => ({ optionId, name, kind })),
    }).data;
    if (
      !review ||
      !this.safe(review) ||
      new Set(options.map((o) => o.optionId)).size !== options.length
    )
      return denied;
    return new Promise((resolve) => {
      const timer = setTimeout(() => finish(), this.limits.choice);
      const finish = (optionId?: string) => {
        if (optionId !== undefined && !options.some((o) => o.optionId === optionId)) return false;
        const selected = optionId !== undefined && Date.now() < expiresAt && !this.stopping;
        if (!this.pending.delete(permissionId)) return false;
        clearTimeout(timer);
        resolve(selected ? { outcome: { outcome: "selected", optionId } } : denied);
        this.emit({ kind: "resolved", permissionId });
        return selected;
      };
      this.pending.set(permissionId, finish);
      this.emit({ kind: "permission", permission: review });
    });
  }
  private corrections = Promise.resolve();
  private unsafe = false;
  steer({ text, inputId, deadline }: Steer) {
    this.corrections = this.corrections.then(async () => {
      const { live, binding, evidence } = this.prepared;
      let outcome: "injected" | "promptRequired" | "unknown" = "promptRequired";
      if (
        !this.closed &&
        !this.stopping &&
        !this.pending.size &&
        evidence.compatible &&
        !this.unsafe &&
        Date.now() < deadline
      ) {
        outcome = "unknown";
        try {
          const reply = await live.connection.agent.request("_session/steering", {
            sessionId: binding.sessionId,
            prompt: [{ type: "text", text }],
            _meta: { steering: { idleBehavior: "promptRequired" } },
          });
          if (
            reply &&
            typeof reply === "object" &&
            "outcome" in reply &&
            (reply.outcome === "injected" || reply.outcome === "promptRequired")
          )
            outcome = reply.outcome;
        } catch {
          /* A broken reply gives no evidence of non-consumption. */
        }
      }
      this.flush();
      this.emit({ kind: "steered", inputId, outcome });
      if (outcome === "unknown") {
        this.unsafe = true;
        live.fail("protocol_error");
      }
    });
  }
  decide(id: string, option: string) {
    return this.pending.get(id)?.(option) ?? false;
  }
  cancel() {
    if (this.closed || this.stopping) return;
    this.stopping = true;
    const { live, binding } = this.prepared;
    void live.connection.agent
      .notify("session/cancel", { sessionId: binding.sessionId })
      .catch(() => live.fail("protocol_error"));
    for (const finish of this.pending.values()) finish();
    this.timer = setTimeout(() => live.fail("timeout"), this.limits.cancel);
  }
  async run(text: string): Promise<Progress> {
    const { live, binding } = this.prepared;
    live.listen({
      update: (value) => this.update(value),
      permission: (value) => this.request(value),
    });
    try {
      const result = await live.connection.agent.request("session/prompt", {
        sessionId: binding.sessionId,
        prompt: [
          ...(this.prepared.prefix ? [{ type: "text" as const, text: this.prepared.prefix }] : []),
          { type: "text", text },
        ],
      });
      return { kind: "stopped", reason: stopReason.parse(result.stopReason) };
    } catch (error) {
      if (error instanceof RequestError && !live.connection.signal.aborted)
        return { kind: "failed", code: failure(error) };
      return { kind: "unknown" };
    } finally {
      this.closed = true;
      live.listen(undefined);
      this.flush();
      for (const finish of this.pending.values()) finish();
      await this.corrections;
      clearTimeout(this.timer);
    }
  }
}
