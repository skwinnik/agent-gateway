import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { ChatsSkeleton } from "./components/chat-layout";
import { TableSkeleton } from "./components/loading";
import { client } from "./client";
import type { Daemon } from "./contract";
import { AppSidebar } from "./components/app-sidebar";
import { DataTable } from "./components/data-table";
import { Runtimes } from "./components/runtimes";
import { SiteHeader } from "./components/site-header";
import { useIsMobile } from "./hooks/use-mobile";
import { useNavigation } from "./navigation";

const TelegramDirectory = lazy(async () => ({
  default: (await import("./components/telegram-directory")).TelegramDirectory,
}));
const Mcp = lazy(async () => ({ default: (await import("./components/mcp")).Mcp }));
const Telegram = lazy(async () => ({ default: (await import("./components/telegram")).Telegram }));
const AgentDetail = lazy(async () => ({
  default: (await import("./components/agent-detail")).AgentDetail,
}));
const Providers = lazy(async () => ({
  default: (await import("./components/providers")).Providers,
}));
const Agents = lazy(async () => ({ default: (await import("./components/agents")).Agents }));
const Chats = lazy(async () => ({ default: (await import("./components/chats")).Chats }));

export function Dashboard() {
  const route = useNavigation();
  const mobile = useIsMobile();
  const [rail, setRail] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [drawer, setDrawer] = useState(false);
  const [daemons, setDaemons] = useState<Daemon[]>();
  const [live, setLive] = useState<boolean>();
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string>();
  useEffect(() => {
    if (!mobile) setDrawer(false);
  }, [mobile]);
  function home() {
    setSelected(undefined);
    setDrawer(false);
  }
  const [agentCount, setAgentCount] = useState<number>();
  useEffect(() => {
    if (route.page !== "daemons") setSelected(undefined);
  }, [route.page]);
  const host = route.page === "daemons" ? daemons?.find((d) => d.daemonId === selected) : undefined;
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0;
  }, [route.page, route.id, host?.daemonId]);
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
    <div className="flex h-dvh">
      <AppSidebar
        mobile={mobile}
        open={drawer}
        rail={rail}
        home={home}
        toggleRef={toggleRef}
        close={() => setDrawer(false)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <SiteHeader
          route={route}
          home={home}
          host={host?.name}
          total={
            route.page === "daemons"
              ? daemons?.length
              : route.page === "agents"
                ? agentCount
                : undefined
          }
          toggleRef={toggleRef}
          expanded={mobile ? drawer : !rail}
          toggle={() => (mobile ? setDrawer(!drawer) : setRail(!rail))}
          live={live}
        />
        <main ref={main} className="@container min-h-0 flex-1 overflow-y-auto">
          {route.page === "mcp" ? (
            <Suspense fallback={<TableSkeleton label="MCP servers" />}>
              <Mcp
                key={route.id}
                id={route.id}
                live={live}
                agentsTab={route.agentsTab}
                daemons={daemons}
              />
            </Suspense>
          ) : route.page === "providers" ? (
            <Suspense fallback={<TableSkeleton label="providers" />}>
              <Providers live={live} />
            </Suspense>
          ) : route.page === "telegram-directory" ? (
            <Suspense fallback={<TableSkeleton label="users and groups" />}>
              <TelegramDirectory />
            </Suspense>
          ) : route.page === "telegram" ? (
            <Suspense fallback={<TableSkeleton label={route.id ? "bot details" : "bots"} />}>
              <Telegram
                key={[route.id, route.returnAgentId].join("/")}
                id={route.id}
                agentsTab={route.agentsTab}
                daemons={daemons}
                returnAgentId={route.returnAgentId}
              />
            </Suspense>
          ) : route.page === "agents" ? (
            <Suspense fallback={<TableSkeleton label={route.id ? "agent" : "agents"} />}>
              {route.id ? (
                <AgentDetail
                  key={route.id}
                  agentId={route.id}
                  botId={route.connectionId}
                  configuration={route.configuration}
                  integrations={route.integrations}
                  daemons={daemons}
                />
              ) : (
                <Agents daemons={daemons} onCount={setAgentCount} />
              )}
            </Suspense>
          ) : route.page === "chats" ? (
            <Suspense fallback={<ChatsSkeleton hasThread={!!route.id} />}>
              <Chats daemons={daemons} />
            </Suspense>
          ) : host ? (
            <Runtimes
              key={[host.daemonId, host.state, live, host.version].join("-")}
              host={host}
              live={!!live}
            />
          ) : (
            <DataTable daemons={daemons} open={setSelected} live={live} refresh={refresh} />
          )}
        </main>
      </div>
    </div>
  );
}
