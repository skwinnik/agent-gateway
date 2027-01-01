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
      className={cn("flex min-w-0 items-center gap-3 border border-amber-200 text-sm", className)}
    >
      <CircleAlert className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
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
  label: "daemons" | "agents" | "runtimes" | "bots" | "users and groups";
}) {
  const runtimes = label === "runtimes";
  const agents = label === "agents";
  return (
    <Loading label={label}>
      {!runtimes && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
          <Skeleton className="h-9 w-64 max-w-full rounded-lg" />
          <Skeleton className="h-9 w-full rounded-lg sm:w-60" />
        </div>
      )}
      <div className="@container divide-y overflow-hidden rounded-xl border shadow-xs">
        <div
          className={cn(
            "flex items-center justify-between bg-slate-50 px-4",
            runtimes ? "h-13" : "h-10",
            agents && "@max-4xl:hidden",
          )}
        >
          <Skeleton className="h-3 w-24" />
          {runtimes && <Skeleton className="h-7 w-20" />}
        </div>
        {[0, 1, 2, 3].map((row) => (
          <div
            key={row}
            className={cn("flex items-center gap-4 p-4", agents && "@max-4xl:flex-wrap")}
          >
            {label === "daemons" && <Skeleton className="hidden size-9 rounded-lg lg:block" />}
            <div className={cn("grid min-w-0 flex-1 gap-2 py-1", agents && "@max-4xl:basis-full")}>
              <Skeleton className={row % 2 ? "h-3.5 w-1/3" : "h-3.5 w-1/2"} />
              {!agents && label !== "daemons" && <Skeleton className="h-2.5 w-5/6 max-w-64" />}
            </div>
            {agents && (
              <div className="grid flex-1 gap-2 @max-4xl:basis-full">
                <Skeleton className="h-3.5 w-1/3" />
                <Skeleton className="h-2.5 w-2/3" />
              </div>
            )}
            <Skeleton className="h-5 w-16 rounded-full" />
            {label === "daemons" && (
              <>
                <Skeleton className="mx-auto hidden h-3 w-[10%] @xl:block" />
                <Skeleton className="mx-auto hidden h-3 w-[10%] @xl:block" />
              </>
            )}
            <Skeleton className="ml-auto h-7 w-20 @max-xl:w-7" />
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
        <div className="flex items-center gap-3 rounded-lg border p-3" key={row}>
          <Skeleton className="size-4 rounded-full" />
          <Skeleton className={row % 2 ? "h-4 w-2/5" : "h-4 w-3/5"} />
        </div>
      ))}
    </Loading>
  );
}

export function ChatListSkeleton() {
  return (
    <Loading label="chats" className="min-h-0 space-y-1 overflow-hidden p-2">
      {[0, 1, 2, 3, 4].map((row) => (
        <div className="grid gap-2 p-3" key={row}>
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
      className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-7 overflow-hidden px-5 py-6 sm:px-8"
    >
      {[0, 1].map((row) => (
        <div key={row} className="grid gap-7">
          <div className="grid justify-items-end gap-2">
            <Skeleton className="h-3 w-20" />
            <Skeleton
              className={cn("h-10 rounded-2xl rounded-tr-sm bg-secondary", row ? "w-2/5" : "w-3/5")}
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
