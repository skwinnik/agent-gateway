import { Alert, Button, Skeleton } from "@agent-gateway/ui-kit";
import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";

export function LoadFailure({
  children,
  retry,
  retryLabel = "Retry",
  className,
}: {
  children: ReactNode;
  retry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <Alert
      tone="warning"
      className={cn(
        "mx-4 my-2 flex min-w-0 flex-wrap items-center gap-2 border border-amber-200 text-sm sm:mx-5",
        className,
      )}
    >
      <CircleAlert className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 basis-36 wrap-anywhere">{children}</span>
      {retry && (
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          {retryLabel}
        </Button>
      )}
    </Alert>
  );
}

function Loading({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">Loading {label}…</span>
      {children}
    </div>
  );
}

export function TableSkeleton({
  label,
}: {
  label:
    | "providers"
    | "agents"
    | "runtimes"
    | "bots"
    | "MCP servers"
    | "MCP connections"
    | "users and groups"
    | "agent"
    | "bot details";
}) {
  const detail = label === "agent" || label === "bot details";
  const filters = label === "agents";
  return (
    <Loading label={label} className="@container">
      {label !== "runtimes" && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 sm:px-5">
          <Skeleton className={filters ? "h-control w-72 max-w-full" : "h-5 w-32"} />
          <div className="flex flex-1 justify-end gap-2">
            {filters && <Skeleton className="h-control min-w-32 flex-1 @2xl:max-w-56" />}
            <Skeleton className="h-control w-32" />
          </div>
        </div>
      )}
      <div className="divide-y border-b">
        {filters && (
          <div className="flex h-9 items-center px-2 @2xl:px-4">
            <Skeleton className="h-3 w-16" />
          </div>
        )}
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex min-h-14 items-center gap-3 px-4 py-1">
            <div className="grid min-w-0 flex-1 gap-1">
              <Skeleton className={row % 2 ? "h-3.5 w-1/3" : "h-3.5 w-1/2"} />
              <Skeleton className="h-3 w-5/6 max-w-64" />
            </div>
            {!detail && <Skeleton className="h-4 w-16" />}

            <Skeleton className="ml-auto h-7 w-24 @max-sm:w-7" />
          </div>
        ))}
      </div>
    </Loading>
  );
}

export function ChoicesSkeleton() {
  return (
    <Loading label="choices" className="grid gap-2">
      {[0, 1, 2].map((row) => (
        <div className="flex items-center gap-2 rounded-md border p-2" key={row}>
          <Skeleton className="size-4 rounded-full" />
          <Skeleton className={row % 2 ? "h-4 w-2/5" : "h-4 w-3/5"} />
        </div>
      ))}
    </Loading>
  );
}

export function ChatListSkeleton() {
  return (
    <Loading label="chats" className="min-h-0 space-y-0.5 overflow-hidden p-1.5">
      {[0, 1, 2, 3, 4].map((row) => (
        <div className="grid gap-1.5 px-2.5 py-2" key={row}>
          <div className="flex items-center justify-between">
            <Skeleton className={row % 2 ? "h-4 w-1/3" : "h-4 w-1/2"} />
            <Skeleton className="h-3 w-12" />
          </div>
          <Skeleton className="h-3 w-1/4" />
          <Skeleton className={row % 2 ? "h-3 w-2/3" : "h-3 w-5/6"} />
        </div>
      ))}
    </Loading>
  );
}

export function HistorySkeleton() {
  return (
    <Loading
      label="history"
      className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-hidden px-4 py-4 sm:px-5"
    >
      {[0, 1].map((row) => (
        <div key={row} className="grid gap-4">
          <div className="grid justify-items-end gap-2">
            <Skeleton className="h-3 w-20" />
            <Skeleton
              className={cn("h-10 rounded-lg rounded-tr-sm bg-secondary", row ? "w-2/5" : "w-3/5")}
            />
          </div>
          <div className="grid gap-2">
            <Skeleton className="mb-1 h-3 w-28" />
            <Skeleton className="h-3 w-5/6" />
            <Skeleton className={row ? "h-3 w-1/4" : "h-3 w-2/3"} />
          </div>
        </div>
      ))}
    </Loading>
  );
}
