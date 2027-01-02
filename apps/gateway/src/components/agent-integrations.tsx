import { useCallback, useEffect, useRef, useState } from "react";
import { Cable, ChevronDown, Plus, Send } from "lucide-react";
import {
  Alert,
  Badge,
  Switch,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Select,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
} from "@agent-gateway/ui-kit";
import type { Agent, BotAccount, BotManagement, ConnectionRecord } from "../resources";
import { ManagedRegistration } from "./managed-registration";
import { ManagedCredentials, ChangedUser, useRotationWarnings } from "./managed-credentials";
import { SettingsEditor } from "./telegram-settings";
import { directoryLabels } from "./telegram-labels";
import { AssignmentReview, AssignmentCard } from "./telegram-assignment-review";
import { pollingTones } from "./telegram-tree";
import { scopeKey } from "../telegram/policy";
import { assignmentLabels, coverage, releases } from "./telegram-assignments";
import { client, ManagementError } from "../client";
import { LoadFailure } from "./loading";
import { useResource } from "../hooks/use-resource";
import { agentLink, telegramBotLink } from "../navigation";

type Props = {
  agent: Agent;
  connections?: ConnectionRecord[];
  failed?: boolean;
  selected?: string;
  refresh: () => Promise<void>;
};
export function AgentIntegrations({ agent, connections, selected, refresh, failed }: Props) {
  const { warnings, report } = useRotationWarnings();
  const bots = useResource(client.listBots);
  const management = useResource(client.getBotManagement);
  const { reload: refreshManagement } = management;
  async function reload() {
    await Promise.all([refresh(), bots.reload(), refreshManagement()]);
  }
  const { reload: refreshBots } = bots;
  useEffect(() => {
    function reconnect() {
      void refreshBots();
      void refreshManagement();
      void refresh();
    }
    const timer = setInterval(reconnect, 10000);
    window.addEventListener("online", reconnect);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", reconnect);
    };
  }, [refresh, refreshBots, refreshManagement]);
  const accounts = bots.data?.bots;
  if (!connections)
    return (
      <>
        {warnings}
        {failed ? (
          <LoadFailure retry={reload}>Could not load connections.</LoadFailure>
        ) : (
          <p role="status">Loading connections…</p>
        )}
      </>
    );
  const missing = selected && !connections.some((c) => c.botId === selected);
  return (
    <section aria-label="Integrations" className="grid min-w-0 grid-cols-1 gap-2">
      <div className="flex min-h-9 flex-wrap items-center justify-end gap-2">
        {bots.data && (
          <ConnectBot
            agent={agent}
            allBots={bots.data.bots}
            accounts={management.data?.accounts ?? []}
            refreshManagement={refreshManagement}
            bots={bots.data.bots.filter((b) => !connections.some((c) => c.botId === b.botId))}
            reload={reload}
          />
        )}
      </div>
      {warnings}
      {management.failed && (
        <LoadFailure retry={reload}>Could not load bot management.</LoadFailure>
      )}
      {missing && <Alert>This bot is no longer connected to this agent.</Alert>}
      {bots.failed ? (
        <LoadFailure retry={reload}>Could not load Telegram bots.</LoadFailure>
      ) : !accounts ? (
        <p role="status">Loading Telegram bots…</p>
      ) : !connections.length ? (
        <EmptyState
          title="No integrations connected"
          icon={<Cable className="size-7 text-primary" />}
        >
          Connect an integration to give people access to this agent.
        </EmptyState>
      ) : (
        connections.map((c) => {
          const bot = accounts.find((b) => b.botId === c.botId);
          return bot ? (
            <ConnectionCard
              key={c.botId}
              bot={bot}
              connection={c}
              accounts={management.data?.accounts}
              report={report}
              bots={accounts}
              reading={bots.loading || management.loading}
              open={selected === c.botId}
              agent={agent}
              reload={reload}
            />
          ) : (
            <LoadFailure key={c.botId} retry={reload}>
              Bot unavailable.
            </LoadFailure>
          );
        })
      )}
    </section>
  );
}
type CardProps = {
  accounts?: BotManagement[];
  bots?: BotAccount[];
  reading?: boolean;
  report?: (bot: BotAccount, confirmed: boolean) => void;
  bot: BotAccount;
  connection: ConnectionRecord;
  open: boolean;
  agent?: Agent;
  reload: () => Promise<void>;
};
type Operation = "Enable" | "Disable" | "Disconnect";
export function ConnectionCard({
  bot,
  connection: c,
  open,
  agent,
  reload,
  accounts,
  bots,
  reading = false,
  report,
}: CardProps) {
  const [action, show] = useState<{
    operation: Operation;
    pair: ConnectionRecord;
    trigger: Element | null;
  }>();
  const account = accounts?.find((a) => a.botId === bot.botId);
  function review(operation: Operation) {
    show({ operation, pair: c, trigger: document.activeElement });
  }
  const { groups, private: direct } = c.settings;
  return (
    <article className="grid min-w-0 grid-cols-1 gap-2.5 border-t py-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="rounded-md bg-secondary p-1.5 text-primary">
            <Send size={16} />
          </span>
          <div className="grid min-w-0 gap-1">
            <a
              className="font-medium wrap-anywhere hover:text-primary hover:underline"
              href={telegramBotLink(bot.botId)}
            >
              @{bot.identity.usernames[0]}
            </a>
            <Badge variant="dot" className="justify-self-start" tone={pollingTones[bot.status]}>
              Bot {bot.status}
            </Badge>
          </div>
        </div>
        <Switch
          label={`Connection to @${bot.identity.usernames[0]}`}
          checked={c.enabled}
          disabled={!!action || (!c.enabled && !agent?.available)}
          onCheckedChange={(enabled) => review(enabled ? "Enable" : "Disable")}
        />
      </div>
      {bot.diagnostic && <Alert tone="warning">{bot.diagnostic}</Alert>}
      {bots && report && (
        <ManagedCredentials
          report={report}
          bot={bot}
          accounts={accounts}
          bots={bots}
          reading={reading}
          reload={reload}
        />
      )}
      <div className="@container flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs @sm:flex @sm:flex-wrap">
          {(
            [
              ["Private users", direct.users.length + (direct.enabled ? "" : " (off)")],
              ["Groups", groups.length],
              ["All topics", groups.filter((g) => g.topicScope === "all").length],
              ["Explicit topics", groups.reduce((n, g) => n + g.topics.length, 0)],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex items-baseline gap-1.5">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-semibold whitespace-nowrap tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-2.5">
          {agent && (
            <a
              className="font-medium text-primary hover:underline"
              href={agentLink(c.agentId, open ? undefined : c.botId)}
            >
              {open ? "Close settings" : "Settings"}
            </a>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive"
            onClick={() => review("Disconnect")}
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
              account={account}
              stale={
                action.pair.revision !== c.revision ||
                action.pair.revision !== bot.revision ||
                (account !== undefined && account.revision !== c.revision) ||
                action.pair.enabled !== c.enabled ||
                (action.operation === "Enable" && !agent?.available)
              }
            />
          )}
        </div>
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
  allBots,
  accounts,
  refreshManagement,
  reload,
}: {
  agent: Agent;
  bots: BotAccount[];
  allBots: BotAccount[];
  accounts: BotManagement[];
  refreshManagement: () => Promise<void>;
  reload: () => Promise<void>;
}) {
  const [open, show] = useState(false),
    [selected, select] = useState(""),
    [pending, setPending] = useState(false),
    [error, fail] = useState("");
  const bot = bots.find((b) => b.botId === selected);
  const [unavailable, setUnavailable] = useState<string>();
  async function registered(id: string) {
    const origin = location.hash;
    const [current, child] = await Promise.all([
      client.getAgent(agent.agentId).catch(() => null),
      client.getBot(id),
    ]);
    await reload();
    if (location.hash !== origin) return;
    if (!current?.available || current.agentId !== agent.agentId || child.botId !== id) {
      select("");
      setUnavailable(id);
      return;
    }
    select(child.botId);
    fail("");
  }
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
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" disabled={!agent.available}>
            <Plus />
            Connect
            <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              fail("");
              setUnavailable(undefined);
              select("");
              show(true);
            }}
          >
            <Send />
            Telegram bot
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {open && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!pending) show(v);
          }}
        >
          <DialogContent showCloseButton={!pending}>
            <DialogHeader>
              <DialogTitle>Connect Telegram bot</DialogTitle>
              <DialogDescription className="wrap-anywhere">{agent.name}</DialogDescription>
            </DialogHeader>
            {unavailable ? (
              <Alert tone="warning">
                Agent unavailable. The bot is idle.{" "}
                <a className="underline" href={telegramBotLink(unavailable)}>
                  Open bot
                </a>
              </Alert>
            ) : bots.length ? (
              <Select
                label="Telegram bot"
                placeholder="Select a bot"
                disabled={pending}
                value={bot?.botId ?? ""}
                options={bots.map((b) => ({
                  value: b.botId,
                  label: "@" + b.identity.usernames[0],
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
            {!unavailable && !pending && agent.available && (
              <ManagedRegistration
                bots={allBots}
                accounts={accounts}
                refresh={refreshManagement}
                registered={registered}
              />
            )}
            {!accounts.some((a) => a.status === "ready") && (
              <p className="text-sm text-muted-foreground">
                Enable Bot Management Mode on a{" "}
                <a className="text-primary underline" href="#/gateways/telegram">
                  Telegram account
                </a>{" "}
                to create a managed bot.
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
  trigger,
  stale,
  account,
  operation,
  pair,
  bot,
  close,
  reload,
  deleted,
}: {
  operation: Operation;
  trigger: Element | null;
  stale: boolean;
  account?: BotManagement;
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
      if (operation === "Disable") return {};
      const [summary, { agents }, management] = await Promise.all([
        client.getAssignments(botId),
        client.listAgents(),
        operation === "Enable" ? client.getBotManagement() : undefined,
      ]);
      if (summary.revision !== revision || summary.botId !== botId) throw Error();
      const current = management?.accounts.find((a) => a.botId === botId);
      if (current && current.revision !== revision) throw Error();
      const directory = summary.assignments.length
        ? await client.getDirectory().catch(() => undefined)
        : undefined;
      const labels = assignmentLabels(
        agents,
        bot.connectedAgentIds,
        directoryLabels(directory, summary.assignments),
      );
      if (operation === "Disconnect") {
        return {
          labels,
          changes: releases(
            pair,
            summary.assignments.filter((a) => a.ownerId !== agentId),
          ),
        };
      }
      const grants = coverage(
        summary.assignments.map((a) => (a.ownerId === agentId ? { ...a, enabled: true } : a)),
        agentId,
      );
      return { current, labels, grants };
    }, [operation, agentId, botId, revision, pair, bot.connectedAgentIds]),
  );
  const result = preview.data;
  async function confirm() {
    if (!preview.data || pending || error || stale) return;
    const origin = location.hash;
    setPending(true);
    try {
      if (operation === "Disconnect") await client.deleteConnection(agentId, botId, revision);
      else
        await client.editConnection(agentId, botId, { revision, enabled: operation === "Enable" });
      await reload();
      close();
      if (operation === "Disconnect" && location.hash === origin)
        location.hash = deleted ? telegramBotLink(botId, "agents") : agentLink(agentId);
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
        className={operation === "Disconnect" ? "sm:max-w-2xl" : undefined}
        showCloseButton={!pending}
        onCloseAutoFocus={() => {
          if (trigger instanceof HTMLElement) trigger.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{operation} connection</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            <span className="block font-medium">@{bot.identity.usernames[0]}</span>
            <span className="mb-1 block">{preview.data?.labels?.agent(agentId) ?? agentId}</span>
            {operation === "Disable"
              ? "Stop active work and discard waiting requests. Assignments stay reserved."
              : operation === "Disconnect"
                ? "Remove these grants and stop work. Reconnecting starts fresh. History stays in Chats."
                : "Review who can reach this agent. Once enabled, participants can run commands on the host and incur charges."}
          </DialogDescription>
        </DialogHeader>
        {operation === "Enable" && <ChangedUser account={preview.data?.current ?? account} />}
        {stale && !pending ? (
          <Alert tone="warning">
            This connection changed. Cancel and review the current settings.
          </Alert>
        ) : preview.failed ? (
          <LoadFailure>Could not verify the current assignments. Cancel and reload.</LoadFailure>
        ) : !result ? (
          <p role="status">Checking assignments…</p>
        ) : result.changes ? (
          <AssignmentReview changes={result.changes} labels={result.labels} />
        ) : result.grants ? (
          result.grants.length ? (
            result.grants.map(({ assignment, exceptions }) => (
              <div className="grid gap-2" key={scopeKey(assignment)}>
                <AssignmentCard assignment={assignment} labels={result.labels} />
                {exceptions.map((topic) => (
                  <AssignmentCard
                    key={scopeKey(topic)}
                    caption="Reserved exception"
                    assignment={topic}
                    labels={result.labels}
                  />
                ))}
              </div>
            ))
          ) : (
            <p>No access grants.</p>
          )
        ) : null}
        {error && <Alert tone="danger">{error}</Alert>}
        <DialogFooter>
          <Button disabled={pending} variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            variant={operation === "Disconnect" ? "destructive" : "default"}
            disabled={pending || stale || !preview.data || !!error}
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
  const { botId, revision } = connection;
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
      {preview.failed ? (
        <LoadFailure retry={refresh}>Could not load assignments.</LoadFailure>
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
