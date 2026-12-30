import { randomUUID } from "node:crypto";
import type WebSocket from "ws";
import {
  AgentError,
  agentProtocol,
  agentRequest,
  gatewayDeadline,
  maxAgentCalls,
  readReply,
  type AgentResult,
  type AgentMethod,
} from "@agent-gateway/protocol";

export type RemoteCall = (
  daemon: string,
  method: AgentMethod,
  params: unknown,
) => Promise<AgentResult>;

// One instance per registration. A replacement has a fresh pending map.
export class Remote {
  private pending = new Map<string, (reply?: unknown) => void>();
  private ws: WebSocket;
  constructor(ws: WebSocket) {
    this.ws = ws;
  }
  async call(method: AgentMethod, params: unknown) {
    if (this.ws.protocol !== agentProtocol) throw new AgentError("unsupported_daemon");
    if (this.pending.size >= maxAgentCalls) throw new AgentError("busy");
    const id = randomUUID();
    const request = agentRequest.parse({ jsonrpc: "2.0", method, id, params });
    return new Promise<AgentResult>((resolve, reject) => {
      const finish = (reply?: unknown) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        try {
          const result = readReply(method, reply);
          if (
            "agentId" in request.params &&
            (!("agentId" in result) || result.agentId !== request.params.agentId)
          )
            throw new AgentError("outcome_unknown");
          resolve(result);
        } catch (error) {
          reject(error);
        }
      };
      const timer = setTimeout(finish, gatewayDeadline);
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
