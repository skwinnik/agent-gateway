import { Bot } from "lucide-react";

export function AgentIdentity({ name }: { name: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 align-middle font-medium">
      <span
        className="grid size-6 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground"
        aria-hidden="true"
      >
        <Bot size={16} />
      </span>
      <span className="min-w-0 wrap-anywhere">{name}</span>
    </span>
  );
}
