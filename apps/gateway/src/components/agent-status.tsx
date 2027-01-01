import { Badge, Tooltip } from "@agent-gateway/ui-kit";
import type { Daemon } from "../contract";
import type { Agent } from "../resources";

const tones = { Ready: "success", "Not ready": "warning", Error: "danger" } as const;

type Readiness = { label: "Ready" } | { label: "Not ready" | "Error"; hint: string };

const repairHints = {
  daemon_deleted:
    "The daemon was deleted. Select a connected daemon and one of its runtimes in Configuration → Edit → Rebind.",
  runtime_deleted: "The runtime was removed. Select a runtime in Configuration → Edit → Rebind.",
};

export function agentStatus(agent: Agent, host?: Daemon): Readiness {
  if (!agent.available) {
    return {
      label: "Error",
      hint: agent.unavailableReason
        ? repairHints[agent.unavailableReason]
        : "The agent's environment is unavailable. Review the daemon and runtime in Configuration → Edit → Rebind.",
    };
  }
  if (host?.state === "online") return { label: "Ready" };
  if (host?.state === "offline")
    return { label: "Not ready", hint: "The daemon is offline. Reconnect it to send messages." };
  if (host?.state === "pending")
    return {
      label: "Not ready",
      hint: "The daemon has not connected yet. Start it on the host to finish registration.",
    };
  return {
    label: "Not ready",
    hint: "The daemon's status is unknown. Check its connection under Daemons.",
  };
}

export function AgentStatus({ status }: { status: Readiness }) {
  const badge = (
    <Badge variant="dot" tone={tones[status.label]} className="whitespace-nowrap">
      {status.label}
    </Badge>
  );
  return status.label === "Ready" ? badge : <Tooltip content={status.hint}>{badge}</Tooltip>;
}
