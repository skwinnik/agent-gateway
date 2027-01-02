import { chatLink, links, type useNavigation } from "../navigation";
import { ChevronRight, PanelLeft } from "lucide-react";
import type { RefObject } from "react";
import { Badge, Button, Separator } from "@agent-gateway/ui-kit";
type Trail = {
  route: ReturnType<typeof useNavigation>;
  host?: string;
  total?: number;
  home: () => void;
};

function Breadcrumbs({ route, host, total, home }: Trail) {
  const { page, id, filters } = route;
  const section = page === "telegram-directory" ? "telegram" : page;
  const parent = links[section];
  const title =
    page === "telegram-directory"
      ? links[page].label
      : host
        ? "Daemon details"
        : id && page === "agents"
          ? "Agent details"
          : id && page === "chats"
            ? "Conversation"
            : id && page === "mcp"
              ? "Server details"
              : id && page === "telegram"
                ? "Bot details"
                : undefined;
  return (
    <nav className="flex min-w-0 items-center gap-2" aria-label="Breadcrumb">
      <div className="hidden shrink-0 items-center gap-2 text-muted-foreground sm:flex">
        <a href="#/" onClick={home} className="hover:text-foreground">
          Agent Gateway
        </a>
        <ChevronRight size={14} />
      </div>
      {title && (
        <>
          <a
            className="shrink-0 text-muted-foreground hover:text-foreground"
            href={section === "chats" ? chatLink(undefined, filters) : parent.href}
            onClick={host ? home : undefined}
          >
            {parent.label}
          </a>
          <ChevronRight className="shrink-0 text-muted-foreground" size={14} />
        </>
      )}
      <h1 className="truncate font-medium" title={title} aria-current="page">
        {title ?? parent.label}
      </h1>
      {!title && total !== undefined && (
        <span className="rounded-md bg-muted px-1.5 text-xs leading-5 text-muted-foreground">
          {total}
        </span>
      )}
    </nav>
  );
}

export function SiteHeader({
  toggleRef,
  toggle,
  live,
  expanded,
  ...trail
}: Trail & {
  toggleRef: RefObject<HTMLButtonElement | null>;
  toggle: () => void;
  live?: boolean;
  expanded: boolean;
}) {
  const status = live === undefined ? "Connecting" : live ? "Online" : "Reconnecting";
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3 sm:gap-3 sm:px-5">
      <Button
        ref={toggleRef}
        size="icon"
        variant="ghost"
        aria-label="Toggle sidebar"
        aria-expanded={expanded}
        className="-ml-2 aria-expanded:bg-transparent aria-expanded:hover:bg-muted"
        onClick={toggle}
      >
        <PanelLeft />
      </Button>
      <Separator orientation="vertical" className="my-auto h-4" />
      <Breadcrumbs {...trail} />
      <Badge
        variant="dot"
        tone={live ? "success" : "warning"}
        role="status"
        aria-label="Gateway connection"
        title={status}
        className="ml-auto shrink-0 max-sm:gap-0 max-sm:px-2"
      >
        <span className="max-sm:sr-only">{status}</span>
      </Badge>
    </header>
  );
}
