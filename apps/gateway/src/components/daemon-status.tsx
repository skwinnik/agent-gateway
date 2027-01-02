import { Badge } from "@agent-gateway/ui-kit";
import type { Daemon } from "../contract";

const tones = { pending: "warning", online: "success", offline: "neutral" } as const;

export function DaemonStatus({ state }: { state: Daemon["state"] }) {
  return (
    <Badge variant="inline" tone={tones[state]} className="capitalize">
      {state}
    </Badge>
  );
}
