import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Send } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Select,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
} from "@agent-gateway/ui-kit";
import type { Agent, BotAccount, ConnectionRecord } from "../resources";
import { SettingsEditor } from "./telegram-settings";
import { ReadinessPanel } from "./telegram-checks";
import { agentLabel, coverage, releases } from "./telegram-assignments";
import { client, ManagementError } from "../client";
import { useResource } from "../hooks/use-resource";
import { agentLink } from "../navigation";

type Props = {
  agent: Agent;
  connections: ConnectionRecord[];
  selected?: string;
  refresh: () => Promise<void>;
};
export function AgentIntegrations({ agent, connections, selected, refresh }: Props) {
  const bots = useResource(client.listBots);
  async function reload() {
    await Promise.all([refresh(), bots.reload()]);
  }
  const { reload: refreshBots } = bots;
  useEffect(() => {
    const timer = setInterval(() => {
      void refreshBots();
      void refresh();
    }, 10000);
    return () => clearInterval(timer);
  }, [refresh, refreshBots]);
  const accounts = bots.data?.bots;
  const missing = selected && !connections.some((c) => c.botId === selected);
  return (
    <section aria-label="Telegram connections" className="grid min-w-0 grid-cols-1 gap-4">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Telegram bots</h2>
        {bots.data && (
          <ConnectBot
            agent={agent}
            bots={bots.data.bots.filter((b) => !connections.some((c) => c.botId === b.botId))}
            reload={reload}
          />
        )}
      </div>
      {missing && <Alert>This bot is no longer connected to this agent.</Alert>}
      {bots.failed ? (
        <Alert>
          Could not load Telegram bots.{" "}
          <Button variant="link" onClick={reload}>
            Retry
          </Button>
        </Alert>
      ) : !accounts ? (
        <p role="status">Loading Telegram bots…</p>
      ) : !connections.length ? (
        <EmptyState title="No connected bots" icon={<Send className="size-7 text-primary" />}>
          Connect a registered Telegram bot to configure access for this agent.
        </EmptyState>
      ) : (
        connections.map((c) => {
          const bot = accounts.find((b) => b.botId === c.botId);
          return bot ? (
            <ConnectionCard
              key={c.botId}
              bot={bot}
              connection={c}
              open={selected === c.botId}
              agent={agent}
              reload={reload}
            />
          ) : (
            <Alert key={c.botId}>
              Bot unavailable.{" "}
              <Button variant="link" onClick={reload}>
                Retry
              </Button>
            </Alert>
          );
        })
      )}
    </section>
  );
}
type CardProps = {
  bot: BotAccount;
  connection: ConnectionRecord;
  open: boolean;
  agent?: Agent;
  reload: () => Promise<void>;
};
type Operation = "Enable" | "Disable" | "Disconnect";
export function ConnectionCard({ bot, connection: c, open, agent, reload }: CardProps) {
  const [action, show] = useState<{ operation: Operation; pair: ConnectionRecord }>();
  const { groups, private: direct } = c.settings;
  return (
    <article className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="rounded-xl bg-secondary p-2.5 text-primary">
            <Send size={20} />
          </span>
          <div className="grid min-w-0 gap-1">
            <a
              className="truncate font-semibold hover:text-primary hover:underline"
              href={"#/gateways/telegram/" + bot.botId}
            >
              @{bot.identity.usernames[0]}
            </a>
            <span className="text-xs text-muted-foreground">
              {bot.identity.id} · Bot {bot.status}
            </span>
          </div>
        </div>
        <Badge tone={c.enabled ? "success" : "neutral"}>{c.enabled ? "Enabled" : "Disabled"}</Badge>
      </div>
      {bot.diagnostic && <Alert tone="warning">{bot.diagnostic}</Alert>}
      <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/50 p-3 sm:grid-cols-4">
        {(
          [
            ["Private users", direct.users.length + (direct.enabled ? "" : " (off)")],
            ["Groups", groups.length],
            ["All topics", groups.filter((g) => g.topicScope === "all").length],
            ["Explicit topics", groups.reduce((n, g) => n + g.topics.length, 0)],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="grid gap-1">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-3">
        {agent && (
          <a
            className="mr-auto font-medium text-primary hover:underline"
            href={agentLink(c.agentId, open ? undefined : c.botId)}
          >
            {open ? "Close settings" : "Settings"}
          </a>
        )}
        {(c.enabled || agent) && (
          <Button
            size="sm"
            variant="outline"
            disabled={!c.enabled && !agent?.available}
            onClick={() => show({ operation: c.enabled ? "Disable" : "Enable", pair: c })}
          >
            {c.enabled ? "Disable" : "Enable"}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          onClick={() => show({ operation: "Disconnect", pair: c })}
        >
          Disconnect
        </Button>
        {action && (
          <ConnectionDialog
            {...action}
            bot={bot}
            close={() => show(undefined)}
            reload={reload}
            deleted={!agent}
          />
        )}
      </div>
      {open && agent && (
        <ConnectionSettings key={c.agentId + c.botId} bot={bot} connection={c} reload={reload} />
      )}
    </article>
  );
}

function failure(e: unknown) {
  return e instanceof ManagementError
    ? e.message
    : "Could not confirm the change. Reload and review the saved connections.";
}
function ConnectBot({
  agent,
  bots,
  reload,
}: {
  agent: Agent;
  bots: BotAccount[];
  reload: () => Promise<void>;
}) {
  const [open, show] = useState(false),
    [selected, select] = useState(""),
    [pending, setPending] = useState(false),
    [error, fail] = useState("");
  const bot = bots.find((b) => b.botId === selected);
  async function connect() {
    if (!bot || pending || !agent.available) return;
    const origin = location.hash;
    setPending(true);
    try {
      const pair = await client.createConnection(agent.agentId, bot.botId, bot.revision);
      await reload();
      show(false);
      if (location.hash === origin) location.hash = agentLink(agent.agentId, pair.botId);
    } catch (e) {
      fail(failure(e));
      select("");
      await reload();
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <Button
        disabled={!agent.available}
        onClick={() => {
          fail("");
          select("");
          show(true);
        }}
      >
        <Plus />
        Connect bot
      </Button>
      {open && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!pending) show(v);
          }}
        >
          <DialogContent className="grid-cols-1 p-6" showCloseButton={!pending}>
            <DialogHeader>
              <DialogTitle>Connect bot</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {agent.name} · {agent.agentId}. New connections start disabled with no access
                grants.
              </DialogDescription>
            </DialogHeader>
            {bots.length ? (
              <Select
                label="Telegram bot"
                placeholder="Select a bot"
                disabled={pending}
                value={bot?.botId ?? ""}
                options={bots.map((b) => ({
                  value: b.botId,
                  label: "@" + b.identity.usernames[0],
                  detail: b.identity.id,
                }))}
                onChange={select}
              />
            ) : (
              <p>
                No other bots available.{" "}
                <a
                  className="text-primary underline"
                  href={"#/gateways/telegram?agent=" + agent.agentId}
                >
                  Add bot
                </a>
              </p>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
            <DialogFooter>
              <Button variant="outline" disabled={pending} onClick={() => show(false)}>
                Cancel
              </Button>
              <Button disabled={!bot || pending || !agent.available} onClick={connect}>
                Connect
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
function ConnectionDialog({
  operation,
  pair,
  bot,
  close,
  reload,
  deleted,
}: {
  operation: Operation;
  pair: ConnectionRecord;
  bot: BotAccount;
  close: () => void;
  reload: () => Promise<void>;
  deleted: boolean;
}) {
  const [pending, setPending] = useState(false),
    [error, fail] = useState("");
  const { botId, agentId, revision } = pair;
  const preview = useResource(
    useCallback(async () => {
      if (operation === "Disable") return [];
      const [summary, { agents }] = await Promise.all([
        client.getAssignments(botId),
        client.listAgents(),
      ]);
      if (summary.revision !== revision || summary.botId !== botId) throw Error();
      if (operation === "Disconnect")
        return releases(
          pair,
          summary.assignments.filter((a) => a.ownerId !== agentId),
          agents,
        );
      const lines = coverage(
        summary.assignments.map((a) => (a.ownerId === agentId ? { ...a, enabled: true } : a)),
        agentId,
        agents,
      );
      return [agentLabel(agents, agentId), ...(lines.length ? lines : ["No access grants."])];
    }, [operation, agentId, botId, revision, pair]),
  );
  async function confirm() {
    if (!preview.data || pending || error) return;
    const origin = location.hash;
    setPending(true);
    try {
      if (operation === "Disconnect") await client.deleteConnection(agentId, botId, revision);
      else
        await client.editConnection(agentId, botId, { revision, enabled: operation === "Enable" });
      close();
      await reload();
      if (operation === "Disconnect" && location.hash === origin)
        location.hash = deleted ? "#/gateways/telegram/" + botId : agentLink(agentId);
    } catch (e) {
      fail(failure(e));
      await reload();
    } finally {
      setPending(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !pending) close();
      }}
    >
      <DialogContent
        className="max-h-[92svh] grid-cols-1 overflow-y-auto p-6"
        showCloseButton={!pending}
      >
        <DialogHeader>
          <DialogTitle>{operation} connection</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            @{bot.identity.usernames[0]} · {agentId}.{" "}
            {operation === "Disable"
              ? "Stop active work and discard waiting requests. Assignments stay reserved."
              : operation === "Disconnect"
                ? "Remove these grants and stop work. Reconnecting starts fresh. History stays in Chats."
                : "Review who can reach this agent. Once enabled, participants can run commands on the host and incur charges."}
          </DialogDescription>
        </DialogHeader>
        {preview.failed ? (
          <Alert>Could not verify the current assignments. Cancel and reload.</Alert>
        ) : !preview.data ? (
          <p role="status">Checking assignments…</p>
        ) : (
          preview.data.map((line) => (
            <p key={line} className="rounded-lg bg-muted p-3 text-sm wrap-anywhere">
              {operation === "Disconnect" && "After release · "}
              {line}
            </p>
          ))
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        <DialogFooter>
          <Button disabled={pending} variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            variant={operation === "Disconnect" ? "destructive" : "default"}
            disabled={pending || !preview.data || !!error}
            onClick={confirm}
          >
            Confirm
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConnectionSettings({
  bot,
  connection,
  reload,
}: Pick<CardProps, "bot" | "connection" | "reload">) {
  const { botId, revision, agentId } = connection;
  const preview = useResource(
    useCallback(async () => {
      const [summary, { agents }] = await Promise.all([
        client.getAssignments(botId),
        client.listAgents(),
      ]);
      return { summary, agents };
    }, [botId]),
  );
  // Keep the editor mounted while checking whether an open draft is stale.
  const seen = useRef(revision);
  const { reload: refreshPreview } = preview;
  useEffect(() => {
    if (seen.current !== revision) void refreshPreview();
    seen.current = revision;
  }, [revision, refreshPreview]);
  const data = preview.data;
  async function refresh() {
    await reload();
    if (preview.failed || data?.summary.revision !== revision) await refreshPreview();
  }
  return (
    <>
      <ReadinessPanel
        key={agentId + botId + revision + "/" + bot.revision}
        bot={bot}
        agentId={agentId}
      />
      {preview.failed ? (
        <Alert>
          Could not load assignments.{" "}
          <Button variant="link" onClick={refresh}>
            Retry
          </Button>
        </Alert>
      ) : !data ? (
        <p role="status">Loading assignments…</p>
      ) : (
        <SettingsEditor
          bot={bot}
          connection={connection}
          summary={data.summary}
          agents={data.agents}
          reload={refresh}
        />
      )}
    </>
  );
}
