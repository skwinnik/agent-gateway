import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Plus, Send } from "lucide-react";
import { client, ManagementError } from "../client";
import type { Bot } from "../telegram/policy";
import { useResource } from "../hooks/use-resource";
import { SettingsEditor } from "./telegram-settings";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Select } from "./ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";

const href = "#/gateways/telegram";
function Status({ bot }: { bot: Bot }) {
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
export function Telegram({ id }: { id?: string }) {
  const agents = useResource(client.listAgents);
  const { data, failed, reload } = useResource(client.listBots);
  type Action = "Add bot" | "Replace token" | "Remove bot" | "Enable bot" | "Disable bot";
  const [dialog, setDialog] = useState<{ action: Action; bot?: Bot }>();
  const modal = dialog?.action,
    saved = dialog?.bot?.settings;
  const [token, secret] = useState(""),
    [agent, select] = useState("");
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const all = agents.data?.agents ?? [],
    available = all.filter((a) => a.available);
  const bot = data?.bots.find((b) => b.botId === id);
  const show = (action: Action) => setDialog({ action, bot });
  const agentName = (id: string) => all.find((a) => a.agentId === id)?.name ?? "Unavailable";
  useEffect(() => {
    const timer = setInterval(() => void reload(), 10000);
    return () => clearInterval(timer);
  }, [reload]);
  const credentials = modal === "Add bot" || modal === "Replace token";
  const canApply =
    !pending &&
    (!credentials || !!token) &&
    (modal !== "Add bot" || available.some((a) => a.agentId === agent));
  function close() {
    secret("");
    select("");
    setError("");
    setDialog(undefined);
  }
  async function apply() {
    if (!canApply) return;
    setPending(true);
    setError("");
    secret("");
    try {
      let next = id;
      if (modal === "Add bot") next = (await client.createBot(token, agent)).botId;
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
      location.hash = href + (next ? "/" + next : "");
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
      {id && (
        <a href={href} className="flex items-center gap-2 text-muted-foreground hover:text-primary">
          <ArrowLeft size={15} />
          Telegram bots
        </a>
      )}
      {failed || agents.failed ? (
        <p role="alert">
          Could not load connections.{" "}
          <Button
            variant="outline"
            onClick={() => {
              void reload();
              void agents.reload();
            }}
          >
            Retry
          </Button>
        </p>
      ) : !data || !agents.data ? (
        <p role="status">Loading Telegram…</p>
      ) : !id ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">Telegram</h1>
              <p className="mt-1.5 text-muted-foreground">
                Connect bots and control who can reach your agents.
              </p>
            </div>
            <Button onClick={() => show("Add bot")}>
              <Plus />
              Add bot
            </Button>
          </div>
          {!data.bots.length ? (
            <div className="grid min-h-72 place-content-center justify-items-center gap-3 rounded-xl border p-5 text-center">
              <Send className="size-10 text-primary" />
              <h2 className="text-lg font-semibold">No Telegram bots yet</h2>
              <p className="max-w-sm text-muted-foreground">
                Add a bot with a token from BotFather and an available agent. Access starts
                disabled.
              </p>
            </div>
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
                      {b.identity.id} · {agentName(b.settings.agentId)}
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
        <p>This connection is no longer available.</p>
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
          {bot.diagnostic && (
            <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-950">
              {bot.diagnostic}
            </p>
          )}
          <SettingsEditor bot={bot} agents={all} reload={reload} />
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
            {modal === "Add bot" &&
              (available.length ? (
                <label className="grid grid-cols-1 gap-2">
                  Default agent
                  <Select
                    label="Default agent"
                    placeholder="Select an agent"
                    disabled={pending}
                    value={agent}
                    options={available.map((a) => ({
                      value: a.agentId,
                      label: a.name,
                      detail: `${a.runtimeId} · ${a.agentId.slice(0, 8)}`,
                    }))}
                    onChange={select}
                  />
                </label>
              ) : (
                <a className="text-primary underline" href="#/agents">
                  Create or repair an agent first
                </a>
              ))}
            {saved && modal === "Enable bot" && (
              <div className="max-h-64 overflow-auto rounded-lg bg-muted p-3 text-sm wrap-anywhere">
                <p>
                  Private ·{" "}
                  {saved.private.enabled ? saved.private.users.join(", ") || "Nobody" : "Disabled"}{" "}
                  · {agentName(saved.agentId)}
                </p>
                {saved.groups.map((g) => (
                  <div key={g.chatId} className="mt-2">
                    <p>
                      {g.chatId} · {g.topicScope === "all" ? "All topics" : "Selected topics"} ·{" "}
                      {g.audience.kind === "everyone"
                        ? "Everyone"
                        : g.audience.users.join(", ") || "Nobody"}{" "}
                      · {agentName(g.agentId ?? saved.agentId)}
                    </p>
                    {g.topics.map((t) => {
                      const a = t.audience ?? g.audience;
                      return (
                        <p className="ml-3" key={t.topicId}>
                          {t.topicId} ·{" "}
                          {a.kind === "everyone" ? "Everyone" : a.users.join(", ") || "Nobody"} ·{" "}
                          {agentName(t.agentId ?? g.agentId ?? saved.agentId)}
                        </p>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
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
