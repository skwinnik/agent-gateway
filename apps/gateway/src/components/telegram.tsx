import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, ChevronDown, KeyRound, Network, Plus, Send, Settings2, Trash2 } from "lucide-react";
import { client, ManagementError } from "../client";
import { managementTones, pollingTones } from "./telegram-tree";
import { TelegramBotTable } from "./telegram-bot-table";
import type { Daemon } from "../contract";
import { AgentIdentity } from "./agent-identity";
import { AgentStatus, agentStatus } from "./agent-status";
import { agentLabels } from "./telegram-labels";
import { useManagedRegistration } from "./managed-registration";
import { ChangedUser, ManagedCredentials, useRotationWarnings } from "./managed-credentials";
import { DetailNavigation } from "./detail-navigation";
import { agentLink, links, telegramBotLink } from "../navigation";
import { ReadinessPanel } from "./telegram-checks";
import type { Agent, BotAccount, BotManagement } from "../resources";
import { LoadFailure, TableSkeleton } from "./loading";
import { useResource } from "../hooks/use-resource";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Switch,
} from "@agent-gateway/ui-kit";

type BotAction =
  | "Change token"
  | "Remove bot"
  | "Enable Bot Management Mode"
  | "Disable Bot Management Mode";
type Props = { daemons?: Daemon[]; id?: string; returnAgentId?: string; agentsTab?: boolean };

export function Telegram({ id, returnAgentId, agentsTab = false, daemons }: Props) {
  const { warnings, report } = useRotationWarnings();
  const agents = useResource(client.listAgents);
  const { data, failed, loading, reload } = useResource(client.listBots);
  const management = useResource(client.getBotManagement);
  const { reload: refreshManagement } = management;
  const accounts = management.data?.accounts ?? [];
  const entry = accounts.find((a) => a.botId === id);
  const children = id ? accounts.filter((a) => a.managedBy?.managerBotId === id) : [];
  const label = (botId: string) =>
    "@" + (data?.bots.find((b) => b.botId === botId)?.identity.usernames[0] ?? "unavailable");
  type Action = "Add bot" | BotAction;
  const [dialog, setDialog] = useState<{ action: Action; bot?: BotAccount } | undefined>(
    !id && returnAgentId ? { action: "Add bot" } : undefined,
  );
  const modal = dialog?.action;
  const [token, secret] = useState("");
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const bot = data?.bots.find((b) => b.botId === id);
  const reading = loading || management.loading;
  const unlinked = !!bot && entry?.revision === bot.revision && entry.managedBy === null;
  const sameBot = !!bot && bot.botId === dialog?.bot?.botId && bot.revision === dialog.bot.revision;
  useEffect(() => {
    if (modal === "Change token" && !pending && !reading && (!sameBot || !unlinked)) close();
  }, [modal, pending, reading, sameBot, unlinked]);
  const previousFocus = useRef<HTMLElement | null>(null);
  function show(action: Action) {
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDialog({ action, bot });
  }
  const names = agentLabels(
    agents.data?.agents ?? [],
    data?.bots.flatMap((b) => b.connectedAgentIds) ?? [],
  );
  const refresh = useCallback(async () => {
    await Promise.all([reload(), refreshManagement()]);
  }, [reload, refreshManagement]);
  const { reload: reloadAgents } = agents;
  const previous = useRef(daemons);
  useEffect(() => {
    if (agentsTab && daemons !== previous.current) void reloadAgents();
    previous.current = daemons;
  }, [agentsTab, daemons, reloadAgents]);
  useEffect(() => {
    function reconnect() {
      void refresh();
      void reloadAgents();
    }
    const timer = setInterval(refresh, 10000);
    window.addEventListener("online", reconnect);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", reconnect);
    };
  }, [refresh, reloadAgents]);
  const addButton = useRef<HTMLButtonElement>(null);
  const focusAdd = () => addButton.current?.focus();
  const registration = useManagedRegistration({
    restoreFocus: focusAdd,
    bots: data?.bots ?? [],
    accounts,
    refresh,
    registered: async (child) => {
      const origin = location.hash;
      await refresh();
      if (location.hash === origin) location.hash = telegramBotLink(child);
    },
  });
  const credentials = modal === "Add bot" || modal === "Change token";
  const reviewingMode =
    modal === "Enable Bot Management Mode" || modal === "Disable Bot Management Mode";
  const currentRevision = sameBot && entry?.revision === bot.revision;
  const canApply =
    !pending &&
    (modal === "Add bot"
      ? !!token
      : !reading && currentRevision && (modal !== "Change token" || (unlinked && !!token)));
  function close() {
    secret("");
    setError("");
    setDialog(undefined);
  }
  async function apply() {
    if (!canApply) return;
    const origin = location.hash;
    setPending(true);
    setError("");
    secret("");
    try {
      let next = id;
      if (modal === "Add bot") next = (await client.createBot(token)).botId;
      else if (dialog?.bot) {
        const bot = dialog.bot;
        if (modal === "Remove bot") {
          await client.deleteBot(bot.botId);
          next = undefined;
        } else if (modal === "Change token")
          await client.editBot(bot.botId, { revision: bot.revision, token });
        else
          await client.setManagementMode(
            bot.botId,
            bot.revision,
            modal === "Enable Bot Management Mode",
          );
      }
      await refresh();
      close();
      if (location.hash === origin)
        location.hash =
          returnAgentId && modal === "Add bot"
            ? agentLink(returnAgentId)
            : next
              ? telegramBotLink(next)
              : links.telegram.href;
    } catch (e) {
      void refresh();
      setError(
        e instanceof ManagementError
          ? e.message
          : "Could not confirm the change. Reload and verify the bot account.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div
      className={
        id ? "grid min-w-0 grid-cols-1 gap-3 px-4 py-3 sm:px-5" : "grid min-w-0 grid-cols-1"
      }
    >
      {id && warnings}
      {management.failed && !id && (
        <LoadFailure retry={refreshManagement}>
          Could not load bot management. You can still add a bot by token.
        </LoadFailure>
      )}
      {returnAgentId && (
        <a className="w-fit px-4 py-2 text-primary" href={agentLink(returnAgentId)}>
          Return to agent
        </a>
      )}
      {failed || (!id && agents.failed) ? (
        <LoadFailure
          retry={() => {
            void reload();
            void agents.reload();
          }}
        >
          Could not load Telegram accounts.
        </LoadFailure>
      ) : !data || (!id && !agents.data) ? (
        <TableSkeleton label={id ? "bot details" : "bots"} />
      ) : !id ? (
        <>
          <div className="flex justify-end border-b px-4 py-2 sm:px-5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={addButton}>
                  <Plus /> Add bot <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => show("Add bot")}>Add by token</DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!registration.canCreate}
                  onSelect={registration.start}
                  aria-describedby={registration.canCreate ? undefined : "manager-required"}
                >
                  Create managed bot
                </DropdownMenuItem>
                {!registration.canCreate && (
                  <p
                    id="manager-required"
                    className="max-w-60 px-2 pb-1.5 text-xs text-muted-foreground"
                  >
                    {management.failed
                      ? "Management status is unavailable."
                      : "Requires a ready manager with Bot Management Mode enabled."}
                  </p>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {registration.dialog}
          </div>
          {!data.bots.length ? (
            <EmptyState
              title="No Telegram bots yet"
              icon={<Send className="size-6 text-primary" />}
            >
              Add a bot with a token from BotFather, then connect it from an agent’s Integrations
              tab.
            </EmptyState>
          ) : (
            <TelegramBotTable
              bots={data.bots}
              accounts={accounts}
              names={names}
              refresh={refresh}
              resume={registration.resume}
              hasSummary={!!management.data}
            />
          )}
        </>
      ) : !bot ? (
        <p>This bot is no longer available.</p>
      ) : (
        <>
          <header className="flex min-w-0 items-center gap-2.5">
            <span className="hidden size-9 shrink-0 place-items-center rounded-md border text-muted-foreground @xl:grid">
              <Send size={18} />
            </span>
            <div className="grid min-w-0 gap-0.5 wrap-anywhere">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 className="text-base font-medium">@{bot.identity.usernames[0]}</h2>
                <Badge
                  variant="dot"
                  tone={pollingTones[bot.status]}
                  className="whitespace-nowrap capitalize"
                >
                  {bot.status}
                </Badge>
              </div>
              <dl className="flex flex-wrap gap-x-4 gap-y-1 text-label">
                <div className="flex gap-1.5">
                  <dt className="text-muted-foreground">Bot ID</dt>
                  <dd className="font-medium">{bot.identity.id}</dd>
                </div>
                <div className="flex gap-1.5">
                  <dt className="text-muted-foreground">Revision</dt>
                  <dd className="font-medium">{bot.revision}</dd>
                </div>
              </dl>
            </div>
            <Button
              aria-label="Remove bot"
              title="Remove bot"
              size="icon"
              variant="outline"
              className="ml-auto text-muted-foreground hover:text-destructive"
              onClick={() => show("Remove bot")}
              disabled={!entry}
            >
              <Trash2 />
            </Button>
          </header>
          <DetailNavigation
            label="Bot details"
            links={[
              {
                label: "Configure",
                icon: Settings2,
                href: telegramBotLink(id),
                current: !agentsTab,
              },
              {
                label: "Agents",
                icon: Bot,
                href: telegramBotLink(id, "agents"),
                current: agentsTab,
              },
            ]}
          />
          {bot.diagnostic && <Alert tone="warning">{bot.diagnostic}</Alert>}
          {management.failed && (
            <LoadFailure retry={refresh}>Could not load bot management.</LoadFailure>
          )}
          {agentsTab ? (
            <>
              <ChangedUser account={entry} />
              {agents.failed ? (
                <LoadFailure retry={agents.reload}>Could not load connected agents.</LoadFailure>
              ) : !agents.data ? (
                <TableSkeleton label="agents" />
              ) : (
                <ConnectedAgents
                  daemons={daemons}
                  bot={bot}
                  agents={agents.data.agents}
                  names={names}
                />
              )}
            </>
          ) : (
            <>
              <section className="grid min-w-0 gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 [&>[role=alert]]:basis-full">
                  <h2 className="flex items-center gap-2 font-medium">
                    <KeyRound size={17} className="text-primary" />
                    Bot token
                  </h2>
                  {unlinked && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={reading}
                      onClick={() => show("Change token")}
                    >
                      Change
                    </Button>
                  )}
                  <ManagedCredentials
                    report={report}
                    key={bot.botId}
                    bot={bot}
                    bots={data.bots}
                    accounts={management.data?.accounts}
                    reading={reading}
                    reload={refresh}
                  />
                </div>
                {entry?.managedBy && (
                  <p className="text-label wrap-anywhere text-muted-foreground">
                    Managed by{" "}
                    <a
                      className="text-primary underline"
                      href={telegramBotLink(entry.managedBy.managerBotId)}
                    >
                      {label(entry.managedBy.managerBotId)}
                    </a>
                  </p>
                )}
              </section>
              {entry && (
                <ManagementMode
                  entry={entry}
                  revision={bot.revision}
                  pending={pending}
                  managedBots={children}
                  label={label}
                  show={show}
                />
              )}
              <ReadinessPanel key={bot.botId + bot.revision} bot={bot} />
            </>
          )}
        </>
      )}
      {modal && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !pending) close();
          }}
        >
          <DialogContent
            className="sm:max-w-md"
            showCloseButton={!pending}
            onCloseAutoFocus={modal === "Add bot" ? focusAdd : () => previousFocus.current?.focus()}
          >
            <DialogHeader>
              <DialogTitle>{modal}</DialogTitle>
              <DialogDescription>
                {modal === "Add bot"
                  ? "Verify a BotFather token. The bot stays idle until you enable a connection on an agent."
                  : modal === "Change token"
                    ? "Only a verified token for the same bot can replace this credential."
                    : modal === "Enable Bot Management Mode"
                      ? "This bot can obtain and revoke managed bots’ tokens. Its agent connections stay unchanged."
                      : modal === "Disable Bot Management Mode"
                        ? "Live requests will end. Managed bots retain their tokens and links, but manager actions stop."
                        : "Active requests will be stopped and waiting work discarded. History stays in Chats. Local removal does not delete the bot or revoke its authority in Telegram."}
              </DialogDescription>
            </DialogHeader>
            {(modal === "Remove bot" || modal === "Disable Bot Management Mode") &&
              children.length > 0 && (
                <Alert tone="warning">
                  Affected bots keep their own credentials.{" "}
                  {modal === "Remove bot" && "Their links will be removed. "}
                  {children.map((a) => label(a.botId)).join(", ")}
                </Alert>
              )}
            {reviewingMode && !pending && !currentRevision && (
              <Alert tone="warning">
                The account changed or is unavailable. Cancel and review the current settings.
              </Alert>
            )}
            {credentials && (
              <label className="grid gap-1.5 font-medium">
                Bot token
                <Input
                  type="password"
                  autoComplete="off"
                  disabled={pending}
                  aria-invalid={!!error}
                  aria-describedby={error ? "token-error" : undefined}
                  value={token}
                  onChange={(e) => secret(e.target.value.trim())}
                />
              </label>
            )}
            {error && (
              <Alert id="token-error" tone="danger">
                {error}
              </Alert>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={pending} onClick={close}>
                Cancel
              </Button>
              <Button
                variant={modal === "Remove bot" ? "destructive" : "default"}
                disabled={!canApply}
                onClick={apply}
              >
                {pending
                  ? "Saving…"
                  : modal === "Add bot"
                    ? "Verify and add"
                    : modal === "Change token"
                      ? "Verify and change"
                      : "Confirm"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function ConnectedAgents({
  daemons,
  bot,
  agents,
  names,
}: {
  bot: BotAccount;
  agents: Agent[];
  daemons?: Daemon[];
  names: Map<string, string>;
}) {
  if (!bot.connectedAgentIds.length)
    return (
      <EmptyState title="No connected agents" icon={<Bot className="size-6 text-primary" />}>
        <a href={links.agents.href} className="text-primary underline">
          Choose an agent
        </a>{" "}
        to connect to this bot.
      </EmptyState>
    );
  const hosts = new Map(daemons?.map((host) => [host.daemonId, host]));
  const byId = new Map(agents.map((agent) => [agent.agentId, agent]));
  return (
    <section aria-label="Connected agents" className="min-w-0 divide-y border-b">
      {bot.connectedAgentIds.map((agentId) => {
        const agent = byId.get(agentId);
        return (
          <div
            key={agentId}
            className="relative flex min-h-10 items-center justify-between gap-3 py-1.5 hover:bg-muted/50 has-[:focus-visible]:bg-muted [&>button]:relative"
          >
            <a
              href={agentLink(agentId, bot.botId)}
              className="flex min-w-0 after:absolute after:inset-0"
            >
              <AgentIdentity name={names.get(agentId) ?? "Deleted agent"} />
            </a>
            {agent && <AgentStatus status={agentStatus(agent, hosts.get(agent.daemonId))} />}
          </div>
        );
      })}
    </section>
  );
}

function ManagementMode({
  pending,
  entry,
  revision,
  managedBots,
  label,
  show,
}: {
  pending: boolean;
  entry: BotManagement;
  revision: number;
  managedBots: BotManagement[];
  label: (id: string) => string;
  show: (action: BotAction) => void;
}) {
  return (
    <section className="grid min-w-0 gap-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 font-medium">
            <Network size={17} className="text-primary" />
            Bot Management Mode
          </h2>
          {entry.status !== "off" && (
            <Badge variant="dot" className="capitalize" tone={managementTones[entry.status]}>
              {entry.status}
            </Badge>
          )}
        </div>
        <Switch
          label="Bot Management Mode"
          checked={entry.managerMode}
          disabled={pending || entry.revision !== revision}
          onCheckedChange={(enabled) =>
            show(enabled ? "Enable Bot Management Mode" : "Disable Bot Management Mode")
          }
        />
      </div>
      <p className="text-label text-muted-foreground">
        A manager can obtain and revoke tokens for bots it manages. This grants no agent access.
      </p>
      {entry.diagnostic && <Alert tone="warning">{entry.diagnostic}</Alert>}
      {entry.status === "error" && (
        <Button
          className="justify-self-start"
          variant="outline"
          size="sm"
          disabled={pending || entry.revision !== revision}
          onClick={() => show("Enable Bot Management Mode")}
        >
          Retry management
        </Button>
      )}
      {managedBots.length > 0 && (
        <div className="flex flex-wrap gap-x-2 gap-y-1 text-label text-muted-foreground">
          Manages{" "}
          {managedBots.map(({ botId }) => (
            <a
              key={botId}
              href={telegramBotLink(botId)}
              className="wrap-anywhere text-primary underline"
            >
              {label(botId)}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
