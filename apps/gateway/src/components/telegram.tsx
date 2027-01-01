import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Plus, Send } from "lucide-react";
import { client, ManagementError } from "../client";
import { agentLabels } from "./telegram-labels";
import { agentLink } from "../navigation";
import { ReadinessPanel } from "./telegram-checks";
import type { BotAccount } from "../resources";
import { LoadFailure } from "./loading";
import { useResource } from "../hooks/use-resource";
import {
  Alert,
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
function Status({ bot }: { bot: BotAccount }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm capitalize">
      <span
        className={
          "size-2 rounded-full " +
          (bot.status === "polling"
            ? "bg-emerald-500"
            : bot.status === "error"
              ? "bg-destructive"
              : bot.status === "connecting"
                ? "bg-amber-500"
                : "bg-slate-400")
        }
      />
      {bot.status}
    </span>
  );
}
export function Telegram({ id, returnAgentId }: { id?: string; returnAgentId?: string }) {
  const agents = useResource(client.listAgents);
  const { data, failed, reload } = useResource(client.listBots);
  type Action = "Add bot" | "Replace token" | "Remove bot";
  const [dialog, setDialog] = useState<{ action: Action; bot?: BotAccount } | undefined>(
    !id && returnAgentId ? { action: "Add bot" } : undefined,
  );
  const modal = dialog?.action;
  const [token, secret] = useState("");
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const all = agents.data?.agents ?? [];
  const bot = data?.bots.find((b) => b.botId === id);
  function show(action: Action) {
    setDialog({ action, bot });
  }
  const names = agentLabels(all, data?.bots.flatMap((b) => b.connectedAgentIds) ?? []);
  const agentName = (id: string) => (agents.data ? names.get(id) : "Agent");
  useEffect(() => {
    const timer = setInterval(() => void reload(), 10000);
    return () => clearInterval(timer);
  }, [reload]);
  const credentials = modal === "Add bot" || modal === "Replace token";
  const canApply = !pending && (!credentials || !!token);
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
        } else await client.editBot(bot.botId, { revision: bot.revision, token });
      }
      close();
      await reload();
      if (location.hash === origin)
        location.hash =
          returnAgentId && modal === "Add bot"
            ? agentLink(returnAgentId)
            : href + (next ? "/" + next : "");
    } catch (e) {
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
      {returnAgentId && (
        <a className="text-primary" href={agentLink(returnAgentId)}>
          Return to agent
        </a>
      )}
      {id && (
        <a href={href} className="flex items-center gap-2 text-muted-foreground hover:text-primary">
          <ArrowLeft size={15} />
          Telegram bots
        </a>
      )}
      {failed || agents.failed ? (
        <LoadFailure
          retry={() => {
            void reload();
            void agents.reload();
          }}
        >
          Could not load Telegram accounts.
        </LoadFailure>
      ) : !data || !agents.data ? (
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
            <Button onClick={() => show("Add bot")}>
              <Plus />
              Add bot
            </Button>
          </div>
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
                  href={href + "/" + b.botId}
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
                        ? b.connectedAgentIds.map(agentName).join(", ")
                        : "No connected agents"}
                    </p>
                    {b.diagnostic && <p className="text-amber-800">{b.diagnostic}</p>}
                  </div>
                  <Status bot={b} />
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
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <h1 className="truncate text-2xl font-semibold tracking-tight">
                @{bot.identity.usernames[0]}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-muted-foreground">
                <Status bot={bot} /> · {bot.identity.id} · Revision {bot.revision}
              </div>
            </div>
            <Button variant="outline" onClick={() => show("Replace token")}>
              Replace token
            </Button>
          </div>
          {bot.diagnostic && <Alert tone="warning">{bot.diagnostic}</Alert>}
          <ReadinessPanel key={bot.botId + bot.revision} bot={bot} />
          <section className="grid min-w-0 gap-3">
            <h2 className="text-lg font-semibold">Connected agents</h2>
            {!bot.connectedAgentIds.length ? (
              <EmptyState title="No connected agents">
                Open{" "}
                <a href="#/agents" className="text-primary underline">
                  Agents
                </a>{" "}
                and choose Connect → Telegram bot on the Integrations tab.
              </EmptyState>
            ) : (
              <div className="divide-y rounded-xl border">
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
                      {agentName(agentId)}
                      {!all.find((a) => a.agentId === agentId)?.available && " · Unavailable"}
                    </span>
                    <ChevronRight size={16} className="shrink-0" />
                  </a>
                ))}
              </div>
            )}
          </section>
          <Button
            variant="destructive"
            className="justify-self-start"
            onClick={() => show("Remove bot")}
          >
            Remove bot
          </Button>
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
                    : "Active requests will be stopped and waiting work discarded. History stays in Chats."}
              </DialogDescription>
            </DialogHeader>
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
