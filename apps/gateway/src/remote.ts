import { randomUUID } from "node:crypto";
import type WebSocket from "ws";
import {
  RuntimeError,
  supportsRuntimes,
  runtimeRequest,
  supportsAssistants,
  modelsProtocol,
  modelsRequest,
  modelsReply,
  type ProviderSettings,
  assistantsRuntimeRequest,
  gatewayDeadline,
  maxRuntimeCalls,
  readReply,
  type RuntimeResult,
  type RuntimeMethod,
} from "@agent-gateway/protocol";

export type RemoteCall = (
  daemon: string,
  method: RuntimeMethod,
  params: unknown,
) => Promise<RuntimeResult>;

export type ListModels = (
  daemonId: string,
  resolve: () => ProviderSettings,
) => ReturnType<Remote["models"]>;

// One instance per registration. A replacement has a fresh pending map.
export class Remote {
  private pending = new Map<string, (reply?: unknown) => void>();
  private ws: WebSocket;
  constructor(ws: WebSocket) {
    this.ws = ws;
  }
  async call(method: RuntimeMethod, params: unknown) {
    if (!supportsRuntimes(this.ws.protocol)) throw new RuntimeError("unsupported_daemon");
    if (this.pending.size >= maxRuntimeCalls) throw new RuntimeError("busy");
    const id = randomUUID();
    const assistants = supportsAssistants(this.ws.protocol);
    const parsed = (assistants ? assistantsRuntimeRequest : runtimeRequest).safeParse({
      jsonrpc: "2.0",
      method,
      id,
      params,
    });
    if (!parsed.success)
      throw new RuntimeError(assistants ? "invalid_request" : "unsupported_daemon");
    const request = parsed.data;
    const reply = await this.exchange(request);
    const result = readReply(method, reply, assistants);
    if (
      "runtimeId" in request.params &&
      (!("runtimeId" in result) || result.runtimeId !== request.params.runtimeId)
    )
      throw new RuntimeError("outcome_unknown");
    return result;
  }

  async models(resolve: () => ProviderSettings) {
    if (this.ws.protocol !== modelsProtocol) throw new RuntimeError("unsupported_daemon");
    if (this.pending.size >= maxRuntimeCalls) throw new RuntimeError("busy");
    const request = modelsRequest.parse({
      jsonrpc: "2.0",
      method: "providers.models",
      id: randomUUID(),
      params: resolve(),
    });
    const reply = modelsReply.safeParse(await this.exchange(request, true));
    if (!reply.success) throw new RuntimeError("daemon_unavailable");
    return reply.data;
  }

  private exchange(request: { id: string }, lookup = false) {
    const { id } = request;
    return new Promise<unknown>((resolve, reject) => {
      const finish = (reply?: unknown) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        if (lookup && reply === undefined) reject(new RuntimeError("daemon_unavailable"));
        else resolve(reply);
      };
      const timer = setTimeout(() => {
        if (lookup && this.pending.delete(id)) reject(new RuntimeError("timeout"));
        else finish();
      }, gatewayDeadline);
      this.pending.set(id, finish);
      try {
        this.ws.send(JSON.stringify(request), (error) => {
          if (error) finish();
        });
      } catch {
        finish();
      }
    });
  }
  receive(data: Buffer) {
    try {
      const reply = JSON.parse(data.toString());
      this.pending.get(reply?.id)?.(reply);
    } catch {
      this.ws.terminate();
    }
  }
  close() {
    for (const finish of this.pending.values()) finish();
  }
}
