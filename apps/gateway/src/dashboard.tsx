import { lazy, Suspense, useEffect, useState } from "react";
import { CircleAlert, Server } from "lucide-react";
import { ChatsSkeleton } from "./components/chat-layout";
import { TableSkeleton } from "./components/loading";
import { client } from "./client";
import type { Daemon } from "./contract";
import { AppSidebar } from "./components/app-sidebar";
import { DataTable } from "./components/data-table";
import { Runtimes } from "./components/runtimes";
import { SiteHeader } from "./components/site-header";
import { AddDaemon } from "./components/add-daemon";
import { Button } from "./components/ui/button";
import { useIsMobile } from "./hooks/use-mobile";
import { useNavigation } from "./navigation";

const Telegram = lazy(async () => ({ default: (await import("./components/telegram")).Telegram }));
const Agents = lazy(async () => ({ default: (await import("./components/agents")).Agents }));
const Chats = lazy(async () => ({ default: (await import("./components/chats")).Chats }));

function Empty() {
  return (
    <div className="grid min-h-84 place-content-center justify-items-center gap-2 rounded-xl border px-5 text-center shadow-xs">
      <div className="relative mb-4 grid h-20 w-52 place-items-center" aria-hidden="true">
        <div className="absolute inset-0 mask-radial-from-20% mask-radial-to-75% bg-[radial-gradient(#bbc9e9_1px,transparent_1px)] bg-size-[10px_10px]" />
        <span className="relative grid size-15 place-items-center rounded-2xl border border-blue-100 bg-linear-to-b from-white to-blue-50 text-primary shadow-md shadow-blue-100">
          <Server className="size-7" strokeWidth={1.6} />
        </span>
      </div>
      <h2 className="text-lg font-semibold tracking-tight">No daemons yet</h2>
      <p className="max-w-75 text-sm leading-6 text-muted-foreground">
        Add your first daemon to connect a macOS or Linux host to this gateway.
      </p>
    </div>
  );
}

export function Dashboard() {
  const route = useNavigation();
  const mobile = useIsMobile();
  const [sidebar, setSidebar] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [daemons, setDaemons] = useState<Daemon[]>();
  const [live, setLive] = useState<boolean>();
  const [lastCreated, setLastCreated] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string>();
  const host = daemons?.find((d) => d.daemonId === selected);
  function refresh() {
    setAttempt((n) => n + 1);
  }
  useEffect(() => {
    return client.watch(
      (records) => {
        setDaemons(records);
        setLive(true);
      },
      () => setLive(false),
    );
  }, [attempt]);

  return (
    <div className="flex min-h-svh">
      <AppSidebar mobile={mobile} open={mobile ? drawer : sidebar} close={() => setDrawer(false)} />
      <div className="min-w-0 flex-1">
        <SiteHeader
          toggle={() => (mobile ? setDrawer(!drawer) : setSidebar(!sidebar))}
          live={live}
        />
        <main
          className={
            route.page === "chats" ? "" : "mx-auto max-w-7xl px-4 py-7 sm:px-8 sm:py-10 lg:px-11"
          }
        >
          {route.page === "telegram" ? (
            <Suspense fallback={<TableSkeleton label="bots" />}>
              <Telegram key={route.id} id={route.id} />
            </Suspense>
          ) : route.page === "agents" ? (
            <Suspense fallback={<TableSkeleton label="agents" />}>
              <Agents daemons={daemons} />
            </Suspense>
          ) : route.page === "chats" ? (
            <Suspense fallback={<ChatsSkeleton hasThread={!!route.id} />}>
              <Chats />
            </Suspense>
          ) : host ? (
            <Runtimes
              key={[host.daemonId, host.state, live, host.version].join("-")}
              host={host}
              live={!!live}
              back={() => setSelected(undefined)}
            />
          ) : (
            <>
              <div className="mb-7 flex items-center justify-between gap-2">
                <div>
                  <h1 className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight sm:text-[30px]">
                    Daemons
                    {daemons && (
                      <span className="rounded-md bg-muted px-2 py-0.5 text-sm font-medium tracking-normal text-muted-foreground">
                        {daemons.length}
                      </span>
                    )}
                  </h1>
                  <p className="mt-1.5 hidden text-sm text-muted-foreground sm:block">
                    Connect hosts and monitor their availability.
                  </p>
                </div>
                <AddDaemon
                  daemons={daemons ?? []}
                  live={live === true}
                  refresh={refresh}
                  onCreated={setLastCreated}
                />
              </div>
              {live === false && (
                <div
                  role="alert"
                  className="mb-5 flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
                >
                  <CircleAlert className="size-4 shrink-0" />
                  {daemons
                    ? "Live updates interrupted. These records may be stale."
                    : "Could not load daemons. Reconnecting…"}
                  <Button className="ml-auto" variant="outline" size="sm" onClick={refresh}>
                    Retry
                  </Button>
                </div>
              )}
              {daemons ? (
                daemons.length ? (
                  <DataTable
                    key={lastCreated}
                    daemons={daemons}
                    open={setSelected}
                    live={live === true}
                    refresh={refresh}
                  />
                ) : (
                  <Empty />
                )
              ) : (
                live === undefined && <TableSkeleton label="daemons" />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
