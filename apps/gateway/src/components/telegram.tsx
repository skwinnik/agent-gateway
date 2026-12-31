import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Plus, Send } from "lucide-react";
import { client, ManagementError } from "../client";
import { agentLabel, coverage } from "./telegram-assignments";
import { agentLink } from "../navigation";
import { ReadinessPanel } from "./telegram-checks";
import type { BotAccount, AssignmentSummary } from "../resources";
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
  type Action = "Add bot" | "Replace token" | "Remove bot" | "Enable bot" | "Disable bot";
  const [dialog, setDialog] = useState<{ action: Action; bot?: BotAccount } | undefined>(
    !id && returnAgentId ? { action: "Add bot" } : undefined,
  );
  const modal = dialog?.action,
    saved = dialog?.bot;
  const [summary, setSummary] = useState<AssignmentSummary>();
  const [token, secret] = useState("");
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const all = agents.data?.agents ?? [];
  const bot = data?.bots.find((b) => b.botId === id);
  function show(action: Action) {
    setDialog({ action, bot });
    setSummary(undefined);
  }
  useEffect(() => {
    if (modal !== "Enable bot" || !saved) return;
    let active = true;
    client.getAssignments(saved.botId).then(
      (result) => {
        if (!active) return;
        if (result.botId === saved.botId && result.revision === saved.revision) setSummary(result);
        else setError("The bot changed. Cancel and review the latest assignments.");
      },
      () => {
        if (active) setError("Cannot verify assignments. Cancel and try again.");
      },
    );
    return () => {
      active = false;
    };
  }, [modal, saved]);
  const agentName = (id: string) => all.find((a) => a.agentId === id)?.name ?? "Unavailable";
  useEffect(() => {
    const timer = setInterval(() => void reload(), 10000);
    return () => clearInterval(timer);
  }, [reload]);
  const credentials = modal === "Add bot" || modal === "Replace token";
  const canApply = !pending && (!credentials || !!token) && (modal !== "Enable bot" || !!summary);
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
        } else
          await client.editBot(bot.botId, {
            revision: bot.revision,
            ...(credentials ? { token } : { enabled: modal === "Enable bot" }),
          });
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
          : "Could not confirm the change. Reload and verify the saved connection.",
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
        <Alert>
          Could not load Telegram accounts.{" "}
          <Button
            variant="outline"
            onClick={() => {
              void reload();
              void agents.reload();
            }}
          >
            Retry
          </Button>
        </Alert>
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
              Add a bot with a token from BotFather. Access starts disabled.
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
                      {b.identity.id} ·{" "}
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
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => show("Replace token")}>
                Replace token
              </Button>
              <Button onClick={() => show(bot.enabled ? "Disable bot" : "Enable bot")}>
                {bot.enabled ? "Disable bot" : "Enable bot"}
              </Button>
            </div>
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
                and choose Connect bot on the Integrations tab.
              </EmptyState>
            ) : (
              <div className="divide-y rounded-xl border">
                {bot.connectedAgentIds.map((agentId) => (
                  <a
                    key={agentId}
                    href={agentLink(agentId, bot.botId)}
                    className="flex items-center justify-between gap-3 p-4 hover:bg-muted"
                  >
                    <span className="wrap-anywhere">{agentLabel(all, agentId)}</span>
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
                  ? "Verify a BotFather token. The bot starts disabled with no access grants."
                  : modal === "Replace token"
                    ? "Only a verified token for the same bot can replace this credential."
                    : modal === "Enable bot"
                      ? "Check the saved audience below. Participants can run commands on the host and incur charges."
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
            {saved &&
              modal === "Enable bot" &&
              (summary ? (
                <div className="grid max-h-72 gap-3 overflow-auto rounded-lg bg-muted p-3 text-sm wrap-anywhere">
                  {!saved.connectedAgentIds.length && <p>No agent will receive requests.</p>}
                  {saved.connectedAgentIds.map((id) => {
                    const first = summary.assignments.find((a) => a.ownerId === id);
                    return (
                      <div key={id} className="grid gap-1">
                        <strong>
                          {agentLabel(all, id)} ·{" "}
                          {!first ? "No access grants" : first.enabled ? "Enabled" : "Disabled"}
                        </strong>
                        {coverage(summary.assignments, id, all).map((line) => (
                          <p key={line}>{line}</p>
                        ))}
                      </div>
                    );
                  })}
                </div>
              ) : (
                !error && <p role="status">Checking assignments…</p>
              ))}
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
