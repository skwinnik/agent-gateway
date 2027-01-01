import { useCallback, useEffect, useState } from "react";
import { Bot, ChevronRight, KeyRound, Network, Plus, Send, Settings2, Trash2 } from "lucide-react";
import { client, ManagementError } from "../client";
import { managementTones, pollingTones } from "./telegram-tree";
import { TelegramBotTable } from "./telegram-bot-table";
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
  EmptyState,
  Input,
} from "@agent-gateway/ui-kit";

type BotAction =
  | "Change token"
  | "Remove bot"
  | "Enable Bot Management Mode"
  | "Disable Bot Management Mode";
type Props = { id?: string; returnAgentId?: string; agentsTab?: boolean };

export function Telegram({ id, returnAgentId, agentsTab = false }: Props) {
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
  function show(action: Action) {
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
  const registration = useManagedRegistration({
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
  const canApply =
    !pending &&
    (modal === "Add bot"
      ? !!token
      : !reading &&
        sameBot &&
        entry?.revision === bot?.revision &&
        !!entry &&
        (modal !== "Change token" || (unlinked && !!token)));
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
      close();
      await refresh();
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
        id
          ? "grid min-w-0 max-w-5xl grid-cols-1 gap-3 px-4 py-3 sm:px-5"
          : "grid min-w-0 grid-cols-1"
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
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2 sm:px-5">
            <p className="min-w-0 flex-1 basis-52 text-label text-muted-foreground">
              {management.data && !accounts.some((a) => a.managerMode || a.diagnostic)
                ? "To create a managed bot, add a bot by token and enable Bot Management Mode on its account."
                : "Register bots and monitor polling. Manage access from each agent’s Integrations tab."}
            </p>
            <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-2">
              {registration.create}
              {registration.dialog}
              <Button onClick={() => show("Add bot")}>
                <Plus />
                Add bot
              </Button>
            </div>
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
                <ConnectedAgents bot={bot} agents={agents.data.agents} names={names} />
              )}
            </>
          ) : (
            <>
              <section className="grid min-w-0 gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                <ManagedCredentials
                  report={report}
                  key={bot.botId}
                  bot={bot}
                  bots={data.bots}
                  accounts={management.data?.accounts}
                  reading={reading}
                  reload={refresh}
                />
              </section>
              {entry && (
                <ManagementMode
                  entry={entry}
                  revision={bot.revision}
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
          <DialogContent className="sm:max-w-md" showCloseButton={!pending}>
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
  bot,
  agents,
  names,
}: {
  bot: BotAccount;
  agents: Agent[];
  names: Map<string, string>;
}) {
  if (!bot.connectedAgentIds.length)
    return (
      <EmptyState title="No connected agents" icon={<Bot className="size-6 text-primary" />}>
        <a href={links.agents.href} className="text-primary underline">
          Choose an agent
        </a>
        , then select Connect → Telegram bot on its Integrations tab.
      </EmptyState>
    );
  return (
    <section className="grid min-w-0 gap-2">
      <h2 className="font-medium">Connected agents</h2>
      <div className="divide-y border-y">
        {bot.status === "idle" && (
          <p className="py-2 text-label text-muted-foreground">
            Open an agent’s Integrations tab to enable a connection.
          </p>
        )}
        {bot.connectedAgentIds.map((agentId) => (
          <a
            key={agentId}
            href={agentLink(agentId, bot.botId)}
            className="flex items-center justify-between gap-3 py-2.5 hover:bg-muted"
          >
            <span className="wrap-anywhere">
              {names.get(agentId)}
              {!agents.find((a) => a.agentId === agentId)?.available && " · Unavailable"}
            </span>
            <ChevronRight size={16} className="shrink-0" />
          </a>
        ))}
      </div>
    </section>
  );
}

function ManagementMode({
  entry,
  revision,
  managedBots,
  label,
  show,
}: {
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
          <Badge variant="dot" className="capitalize" tone={managementTones[entry.status]}>
            {entry.status}
          </Badge>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={entry.revision !== revision}
          onClick={() =>
            show(entry.managerMode ? "Disable Bot Management Mode" : "Enable Bot Management Mode")
          }
        >
          {entry.managerMode ? "Disable management" : "Enable management"}
        </Button>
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
          disabled={entry.revision !== revision}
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
