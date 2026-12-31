import { Skeleton } from "@agent-gateway/ui-kit";
import type { ReactNode } from "react";
import { MessagesSquare } from "lucide-react";
import { ChatListSkeleton, HistorySkeleton } from "./loading";

export function ChatLayout({ thread, children }: { thread?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-[calc(100dvh-4rem)] min-w-0 text-sm">
      {thread || (
        <div className="hidden min-w-0 flex-1 place-content-center justify-items-center gap-2 p-6 text-center md:grid">
          <span className="mb-3 grid size-14 place-items-center rounded-2xl border border-blue-100 bg-linear-to-b from-white to-blue-50 text-primary shadow-md shadow-blue-100">
            <MessagesSquare className="size-6" />
          </span>
          <h2 className="text-lg font-semibold">Select a chat</h2>
          <p className="max-w-72 leading-6 text-muted-foreground">
            Review a conversation or start a live Web chat with an agent.
          </p>
        </div>
      )}
      <section
        aria-label="Chat list"
        className={`${thread ? "hidden md:flex" : "flex"} min-w-0 w-full flex-col md:w-72 md:border-l lg:w-84`}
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
            <div className="flex min-h-17 items-center border-b px-4 sm:px-6">
              <Skeleton className="h-4 w-2/5 max-w-48" />
            </div>
            <HistorySkeleton />
          </div>
        )
      }
    >
      <div className="grid gap-4 border-b p-4">
        <div className="flex h-8 items-center justify-between">
          <Skeleton className="h-6 w-16" />
          <Skeleton className="h-8 w-26 rounded-lg" />
        </div>
        <Skeleton className="h-9 rounded-lg" />
        <div className="-mt-2 grid grid-cols-2 gap-2">
          <Skeleton className="h-9 rounded-lg" />
          <Skeleton className="h-9 rounded-lg" />
        </div>
      </div>
      <ChatListSkeleton />
    </ChatLayout>
  );
}
