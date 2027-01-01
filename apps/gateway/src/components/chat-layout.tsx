import { Skeleton } from "@agent-gateway/ui-kit";
import type { ReactNode } from "react";
import { MessagesSquare } from "lucide-react";
import { ChatListSkeleton, HistorySkeleton } from "./loading";

export function ChatLayout({ thread, children }: { thread?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 min-w-0 text-sm">
      {thread || (
        <div className="hidden min-w-0 flex-1 place-content-center justify-items-center gap-2 p-4 text-center md:grid">
          <span className="grid size-9 place-items-center rounded-md border text-primary">
            <MessagesSquare className="size-5" />
          </span>
          <h2 className="text-base font-medium">Select a chat</h2>
          <p className="max-w-72 text-muted-foreground">
            Review a conversation or start a live Web chat with an agent.
          </p>
        </div>
      )}
      <section
        aria-label="Chat list"
        className={`${thread ? "hidden md:flex" : "flex"} min-h-0 w-full min-w-0 flex-col overflow-y-auto md:w-68 md:shrink-0 md:border-l @4xl:w-80`}
      >
        {children}
      </section>
    </div>
  );
}

export function ChatsSkeleton({ hasThread }: { hasThread: boolean }) {
  return (
    <ChatLayout
      thread={
        hasThread && (
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex min-h-14 items-center border-b px-3 sm:px-5">
              <Skeleton className="h-4 w-2/5 max-w-48" />
            </div>
            <HistorySkeleton />
          </div>
        )
      }
    >
      <div className="grid gap-2 border-b p-3">
        <div className="flex items-center gap-2">
          <Skeleton className="h-control flex-1" />
          <Skeleton className="h-control w-24" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Skeleton className="h-control" />
          <Skeleton className="h-control" />
        </div>
      </div>
      <ChatListSkeleton />
    </ChatLayout>
  );
}
