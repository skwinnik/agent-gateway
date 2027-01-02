import type WebSocket from "ws";
import { randomUUID } from "node:crypto";
import {
  mcpLimits,
  mcpReply,
  mcpRequest,
  sessionFrame,
  sessionLimits,
  sameOwner,
  type McpRequest,
  type McpResult,
  type Owner,
} from "@agent-gateway/protocol";

type Request<T> = T extends McpRequest ? Pick<T, "method" | "params"> : never;
export type ToolRpc = (
  request: Request<McpRequest>,
  signal: AbortSignal,
  progressId?: string,
) => Promise<McpResult>;

// A channel lives for one registration only. Nothing here enters the progress backlog.
export class ToolChannel {
  private pending = new Map<string, { owner: Owner; finish: (value?: McpResult) => void }>();
  constructor(
    private ws: WebSocket,
    private active: AbortSignal,
  ) {
    active.addEventListener(
      "abort",
      () => {
        for (const call of this.pending.values()) call.finish();
      },
      { once: true },
    );
  }
  receive(raw: string) {
    const { id, result } = sessionFrame(mcpReply, raw);
    const call = this.pending.get(id);
    if (call && sameOwner(call.owner, result.owner)) call.finish(result.value);
  }
  request: ToolRpc = async (request, signal, progressId) => {
    const { owner } = request.params;
    const id = "m:" + (progressId ?? randomUUID()),
      jsonrpc = "2.0";
    const message = { ...request, id, jsonrpc };
    const frame = JSON.stringify(message);
    if (
      this.pending.has(id) ||
      this.active.aborted ||
      signal.aborted ||
      this.ws.readyState !== this.ws.OPEN ||
      !mcpRequest.safeParse(message).success ||
      Buffer.byteLength(frame) > sessionLimits.frame
    )
      return { kind: "failure", reason: "unavailable" };
    if (
      this.pending.size >= mcpLimits.concurrent ||
      this.ws.bufferedAmount > sessionLimits.buffer / 2
    )
      return { kind: "failure", reason: "busy" };
    return new Promise<McpResult>((resolve) => {
      const stop = () => {
        finish();
        if (!this.active.aborted && this.ws.readyState === this.ws.OPEN)
          this.ws.send(
            JSON.stringify({ jsonrpc, method: "mcp.cancel", params: { owner, requestId: id } }),
          );
      };
      const timer = setTimeout(
        stop,
        request.method === "mcp.call" ? sessionLimits.choice + 30000 : sessionLimits.setup,
      );
      const finish = (value?: McpResult) => {
        this.pending.delete(id);
        signal.removeEventListener("abort", stop);
        clearTimeout(timer);
        resolve(
          value ?? {
            kind: "failure",
            reason: request.method === "mcp.call" ? "uncertain" : "unavailable",
          },
        );
      };
      this.pending.set(id, { owner, finish });
      signal.addEventListener("abort", stop, { once: true });
      try {
        this.ws.send(frame);
      } catch {
        finish();
      }
    });
  };
}
