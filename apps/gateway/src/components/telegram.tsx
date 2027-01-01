import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Bot,
  ChevronRight,
  KeyRound,
  Network,
  Plus,
  Send,
  Settings2,
  Trash2,
} from "lucide-react";
import { client, ManagementError } from "../client";
import { agentLabels } from "./telegram-labels";
import { ManagedRegistration } from "./managed-registration";
import { ChangedUser, ManagedCredentials } from "./managed-credentials";
import { DetailNavigation } from "./detail-navigation";
import { agentLink, telegramBotLink } from "../navigation";
import { ReadinessPanel } from "./telegram-checks";
import type { Agent, BotAccount, BotManagement } from "../resources";
import { LoadFailure } from "./loading";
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

const href = "#/gateways/telegram";
const botStatus = {
  idle: { tone: "neutral", dot: "bg-slate-400" },
  connecting: { tone: "warning", dot: "bg-amber-500" },
  polling: { tone: "success", dot: "bg-emerald-500" },
  error: { tone: "danger", dot: "bg-destructive" },
} as const;

type BotAction =
  | "Replace token"
  | "Remove bot"
  | "Enable Bot Management Mode"
  | "Disable Bot Management Mode";
type Props = { id?: string; returnAgentId?: string; agentsTab?: boolean };

export function Telegram({ id, returnAgentId, agentsTab = false }: Props) {
  const agents = useResource(client.listAgents);
  const { data, failed, reload } = useResource(client.listBots);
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
  function show(action: Action) {
    setDialog({ action, bot });
  }
  const names = agentLabels(
    agents.data?.agents ?? [],
    data?.bots.flatMap((b) => b.connectedAgentIds) ?? [],
  );
  useEffect(() => {
    const timer = setInterval(() => {
      void reload();
      void refreshManagement();
    }, 10000);
    return () => clearInterval(timer);
  }, [reload, refreshManagement]);
  const credentials = modal === "Add bot" || modal === "Replace token";
  const canApply =
    !pending && (credentials ? !!token : !!entry && entry.revision === dialog?.bot?.revision);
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
        } else if (modal === "Replace token")
          await client.editBot(bot.botId, { revision: bot.revision, token });
        else
          await client.setManagementMode(
            bot.botId,
            bot.revision,
            modal === "Enable Bot Management Mode",
          );
      }
      close();
      await Promise.all([reload(), refreshManagement()]);
      if (location.hash === origin)
        location.hash =
          returnAgentId && modal === "Add bot"
            ? agentLink(returnAgentId)
            : next
              ? telegramBotLink(next)
              : href;
    } catch (e) {
      void refreshManagement();
      void reload();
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
    <div className="mx-auto grid max-w-5xl min-w-0 gap-6 text-sm">
      {management.failed && !id && (
        <LoadFailure retry={refreshManagement}>
          Could not load bot management. You can still add a bot by token.
        </LoadFailure>
      )}
      {returnAgentId && (
        <a className="text-primary" href={agentLink(returnAgentId)}>
          Return to agent
        </a>
      )}
      {id && (
        <a
          href={href}
          className="flex w-fit items-center gap-2 text-muted-foreground hover:text-primary"
        >
          <ArrowLeft size={15} />
          Telegram bots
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
        <p role="status">Loading Telegram…</p>
      ) : !id ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">Telegram</h1>
              <p className="mt-1.5 text-muted-foreground">
                Register bots and monitor polling. Manage access from each agent’s Integrations tab.
              </p>
            </div>
            <div className="flex min-w-0 flex-wrap gap-2">
              <ManagedRegistration
                bots={data.bots}
                accounts={accounts}
                refresh={refreshManagement}
                registered={async (child) => {
                  const origin = location.hash;
                  await Promise.all([reload(), refreshManagement()]);
                  if (location.hash === origin) location.hash = telegramBotLink(child);
                }}
              />
              <Button onClick={() => show("Add bot")}>
                <Plus />
                Add bot
              </Button>
            </div>
          </div>
          {!accounts.some((a) => a.status === "ready") && (
            <p className="text-muted-foreground">
              To create a managed bot, add a bot by token and enable Bot Management Mode on its
              account.
            </p>
          )}
          {!data.bots.length ? (
            <EmptyState
              title="No Telegram bots yet"
              className="min-h-72"
              icon={<Send className="size-10 text-primary" />}
            >
              Add a bot with a token from BotFather, then connect it from an agent’s Integrations
              tab.
            </EmptyState>
          ) : (
            <div className="divide-y overflow-hidden rounded-xl border shadow-xs">
              {data.bots.map((b) => (
                <a
                  href={telegramBotLink(b.botId)}
                  key={b.botId}
                  className="flex items-center gap-4 p-5 hover:bg-muted"
                >
                  <span className="rounded-xl bg-secondary p-3 text-primary">
                    <Send size={20} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <strong className="block truncate">@{b.identity.usernames[0]}</strong>
                    <p className="truncate text-muted-foreground">
                      {b.connectedAgentIds.length
                        ? b.connectedAgentIds.map((id) => names.get(id)).join(", ")
                        : "No connected agents"}
                    </p>
                    {b.diagnostic && <p className="text-amber-800">{b.diagnostic}</p>}
                    {accounts
                      .filter((a) => a.botId === b.botId)
                      .map((a) => (
                        <div key={a.botId} className="text-xs text-muted-foreground">
                          {(a.managerMode || a.diagnostic) && <p>Management · {a.status}</p>}
                          {a.managedBy && (
                            <p className="truncate">Managed by {label(a.managedBy.managerBotId)}</p>
                          )}
                          {a.managedBy?.userChanged && (
                            <p className="text-amber-800">User changed · Review connections</p>
                          )}
                          {a.recoveryRequired && (
                            <p className="text-amber-800">Token recovery required</p>
                          )}
                        </div>
                      ))}
                  </div>
                  <span className="inline-flex items-center gap-2 text-sm capitalize">
                    <span className={"size-2 rounded-full " + botStatus[b.status].dot} />
                    {b.status}
                  </span>
                  <ChevronRight size={17} />
                </a>
              ))}
            </div>
          )}
        </>
      ) : !bot ? (
        <p>This bot is no longer available.</p>
      ) : (
        <>
          <header className="flex min-w-0 items-center gap-4">
            <span className="hidden size-14 shrink-0 place-items-center rounded-2xl border border-blue-100 bg-linear-to-b from-white to-blue-50 text-primary shadow-xs sm:grid">
              <Send size={28} />
            </span>
            <div className="grid min-w-0 gap-1.5 wrap-anywhere">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                  @{bot.identity.usernames[0]}
                </h1>
                <Badge tone={botStatus[bot.status].tone} className="whitespace-nowrap capitalize">
                  {bot.status}
                </Badge>
              </div>
              <dl className="flex flex-wrap gap-x-4 gap-y-1">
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
            <LoadFailure retry={refreshManagement}>
              {agentsTab
                ? "Could not check the bot’s management status."
                : "Could not load bot management. You can still replace the token."}
            </LoadFailure>
          )}
          {agentsTab ? (
            <>
              <ChangedUser account={entry} />
              {agents.failed ? (
                <LoadFailure retry={agents.reload}>Could not load connected agents.</LoadFailure>
              ) : !agents.data ? (
                <p role="status">Loading agents…</p>
              ) : (
                <ConnectedAgents bot={bot} agents={agents.data.agents} names={names} />
              )}
            </>
          ) : (
            <div className="min-w-0 divide-y rounded-xl border shadow-xs">
              <section className="grid min-w-0 gap-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 font-semibold">
                    <KeyRound size={17} className="text-primary" />
                    Bot token
                  </h2>
                  <Button size="sm" variant="outline" onClick={() => show("Replace token")}>
                    Replace token
                  </Button>
                </div>
                {entry?.managedBy && (
                  <p className="wrap-anywhere text-muted-foreground">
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
                  bot={bot}
                  accounts={accounts}
                  reload={async () => {
                    await Promise.all([reload(), refreshManagement()]);
                  }}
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
            </div>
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
            className="max-h-[92svh] grid-cols-1 overflow-y-auto p-6 sm:max-w-md"
            showCloseButton={!pending}
          >
            <DialogHeader>
              <DialogTitle>{modal}</DialogTitle>
              <DialogDescription>
                {modal === "Add bot"
                  ? "Verify a BotFather token. The bot stays idle until you enable a connection on an agent."
                  : modal === "Replace token"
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
              <label className="grid gap-2">
                Bot token
                <Input
                  type="password"
                  autoComplete="off"
                  disabled={pending}
                  value={token}
                  onChange={(e) => secret(e.target.value.trim())}
                />
              </label>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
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
                    : modal === "Replace token"
                      ? "Verify and replace"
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
      <EmptyState title="No connected agents" icon={<Bot className="size-7 text-primary" />}>
        <a href="#/agents" className="text-primary underline">
          Choose an agent
        </a>
        , then select Connect → Telegram bot on its Integrations tab.
      </EmptyState>
    );
  return (
    <section className="grid min-w-0 gap-3">
      <h2 className="text-lg font-semibold">Connected agents</h2>
      <div className="divide-y overflow-hidden rounded-xl border shadow-xs">
        {bot.status === "idle" && (
          <p className="p-4 text-muted-foreground">
            Open an agent’s Integrations tab to enable a connection.
          </p>
        )}
        {bot.connectedAgentIds.map((agentId) => (
          <a
            key={agentId}
            href={agentLink(agentId, bot.botId)}
            className="flex items-center justify-between gap-3 p-4 hover:bg-muted"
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

const managementTones = {
  off: "neutral",
  connecting: "info",
  ready: "success",
  error: "danger",
} as const;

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
    <section className="grid min-w-0 gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-2 font-semibold">
            <Network size={17} className="text-primary" />
            Bot Management Mode
          </h2>
          <Badge className="capitalize" tone={managementTones[entry.status]}>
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
      <p className="text-muted-foreground">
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
        <div className="flex flex-wrap gap-2">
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
