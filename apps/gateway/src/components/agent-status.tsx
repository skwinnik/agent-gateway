import { Badge } from "@agent-gateway/ui-kit";
import type { Daemon } from "../contract";
import type { Agent } from "../resources";

const tones = { Ready: "success", "Not ready": "warning", Error: "danger" } as const;

export function agentStatus(agent: Agent, host?: Daemon): keyof typeof tones {
  if (!agent.available) return "Error";
  return host?.state === "online" ? "Ready" : "Not ready";
}

export function AgentStatus({ status }: { status: keyof typeof tones }) {
  return (
    <Badge variant="dot" tone={tones[status]} className="whitespace-nowrap">
      {status}
    </Badge>
  );
}
