import { ShieldQuestion, Wrench } from "lucide-react";
import { cn } from "cn";
import { runtimeFailures } from "@agent-gateway/protocol";
import type { Turn } from "../resources";
import { Button } from "@agent-gateway/ui-kit";

export function visible(value: string) {
  return value.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (c) => "\\u{" + c.codePointAt(0)!.toString(16).toUpperCase() + "}",
  );
}
const scopes = {
  allow_once: "Allow once",
  allow_always: "Always allow",
  reject_once: "Reject once",
  reject_always: "Always reject",
};
export function Review({
  request,
  disabled,
  select,
}: {
  request: Turn["permissions"][number];
  disabled: boolean;
  select: (option: string) => void;
}) {
  const { tool } = request;
  const mcp = "origin" in request && request.origin === "mcp" ? request : undefined;
  return (
    <fieldset
      disabled={disabled}
      className="min-w-0 space-y-2 rounded-md border border-amber-200 bg-amber-50/60 p-3 text-sm"
    >
      <legend className="flex items-center gap-2 px-1 font-semibold text-amber-950">
        <ShieldQuestion className="size-4" />
        {mcp ? "MCP permission requested" : "Permission requested"}
      </legend>
      {mcp ? (
        <div className="grid min-w-0 gap-1">
          <div className="wrap-anywhere">
            <bdi>{visible(mcp.server)}</bdi> / <code dir="ltr">{visible(mcp.remoteTool)}</code>
          </div>
          <pre
            dir="ltr"
            aria-label="Arguments"
            className="rounded-md border bg-background p-2 text-xs wrap-anywhere whitespace-pre-wrap"
          >
            {visible(mcp.arguments)}
          </pre>
        </div>
      ) : (
        <p className="wrap-anywhere">
          <bdi>{visible(tool.title)}</bdi>{" "}
          {tool.kind && <span className="block text-xs text-muted-foreground">{tool.kind}</span>}
        </p>
      )}
      {tool.command && (
        <div>
          Command
          <pre
            dir="ltr"
            className="mt-1 rounded-md border bg-background p-2 text-xs wrap-anywhere whitespace-pre-wrap"
          >
            {visible(tool.command)}
          </pre>
        </div>
      )}
      {tool.paths?.map((path, i) => (
        <div key={i}>
          Path{" "}
          <code dir="ltr" className="wrap-anywhere whitespace-pre-wrap">
            {visible(path)}
          </code>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {request.options.map((o) => (
          <Button
            type="button"
            key={o.optionId}
            variant="outline"
            className="h-auto max-w-full flex-col items-start gap-0.5 py-1.5 text-left wrap-anywhere whitespace-normal"
            onClick={() => select(o.optionId)}
          >
            <span className="font-semibold">{scopes[o.kind]}</span>
            {!mcp && (
              <bdi className="text-xs font-normal text-muted-foreground">{visible(o.name)}</bdi>
            )}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Expires at {new Date(request.expiresAt).toLocaleTimeString()}
      </p>
    </fieldset>
  );
}

import { piId } from "@agent-gateway/protocol";
const reasons = {
  end_turn: "Completed",
  max_tokens: "Token limit reached",
  max_turn_requests: "Request limit reached",
  refusal: "Agent refused the request",
  cancelled: "Cancelled by the agent. Earlier effects may remain.",
};
const errors = {
  unsupported_instruction_mode:
    "The runtime cannot apply this chat’s instruction mode. Check runtime support before starting another chat.",
  workspace_unavailable: "Check that the workspace exists and is accessible on the host.",
  binding_changed: "The runtime changed during review. Check its settings on the host.",
  context_expired: "The fresh context choice expired.",
  agent_error: "The agent reported an error. Check the provider and host.",
  auth_required:
    "Provider authentication required. Configure provider access in the daemon account.",
};
export function outcome(turn: Turn, runtimeId?: string) {
  if (turn.reconnecting) return "Reconnecting to the original daemon…";
  switch (turn.state) {
    case "preparing":
      return "Preparing session…";
    case "running":
      return "Working…";
    case "awaiting_permission":
      return "Waiting for permission";
    case "awaiting_context":
      return "Not sent";
    case "cancelling":
      return "Stopping…";
    case "cancelled_before_send":
      return "The cancelled message was not sent to the agent.";
    case "outcome_unknown":
      return "Outcome unknown. The agent may have made changes or used provider resources. Check before sending again.";
    case "failed": {
      const code = turn.failure;
      const reason =
        code === "auth_required" && runtimeId === piId
          ? "Provider authentication required. Check the selected key and headers in Providers."
          : code && code in errors
            ? errors[code as keyof typeof errors]
            : code && code in runtimeFailures
              ? runtimeFailures[code as keyof typeof runtimeFailures][1]
              : "Check the daemon.";
      return (turn.promptAuthorized ? "Failed. " : "Not sent to the agent. ") + reason;
    }
    case "stopped":
      return turn.stopReason && reasons[turn.stopReason];
  }
}

const mcpStatuses = {
  pending: "Pending",
  in_progress: "In progress",
  completed: "Completed",
  failed: "Failed",
};

function ToolActivity({ tool }: { tool: Turn["tools"][number] }) {
  const { mcp, title, status } = tool;
  if (mcp) {
    const label =
      title === "MCP outcome unknown"
        ? "Outcome unknown"
        : title === "MCP request declined or expired"
          ? "Declined or expired"
          : status
            ? mcpStatuses[status]
            : "Status unknown";
    return (
      <div className="flex max-w-full flex-wrap items-baseline gap-x-2 gap-y-1 self-start rounded-md border bg-muted px-2 py-1.5 text-xs">
        <bdi className="min-w-0 wrap-anywhere whitespace-pre-wrap">{visible(mcp.server)}</bdi>
        <bdi className="min-w-0 font-mono wrap-anywhere whitespace-pre-wrap">
          {visible(mcp.remoteTool)}
        </bdi>
        <span className="text-muted-foreground">{label}</span>
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex max-w-full flex-wrap items-center gap-1.5 rounded-md border bg-muted px-2 py-1.5 text-xs",
        tool.toolCallId.startsWith("gateway-mcp:") && "self-start",
      )}
    >
      <Wrench className="size-3.5" />
      <bdi className="wrap-anywhere">{visible(title ?? tool.kind ?? "Tool")}</bdi>
      <span className="text-muted-foreground">{status?.replace("_", " ")}</span>
    </div>
  );
}

export function Activity({ turn, id, runtimeId }: { turn: Turn; id: string; runtimeId: string }) {
  const position = turn.messageIds.indexOf(id) + 1;
  const last = position === turn.messageIds.length;
  return (
    <>
      {turn.tools
        .filter((tool) => tool.position === position)
        .map((tool) => (
          <ToolActivity key={tool.toolCallId} tool={tool} />
        ))}
      {last && (
        <p
          aria-live="polite"
          className={
            "max-w-full self-start wrap-anywhere text-xs leading-5 " +
            (["failed", "outcome_unknown"].includes(turn.state)
              ? "text-destructive"
              : "text-muted-foreground")
          }
        >
          {outcome(turn, runtimeId)}
        </p>
      )}
    </>
  );
}
