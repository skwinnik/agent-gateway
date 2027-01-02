import { useEffect, useRef, useState } from "react";
import type { DirectoryLabels } from "./telegram-labels";
import { LoadFailure } from "./loading";
import { Activity } from "lucide-react";
import { client, ManagementError } from "../client";
import type { DirectoryEntry } from "../telegram/directory";
import type { Readiness, BotAccount, DirectoryDiscovery } from "../resources";
import {
  Select,
  Badge,
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@agent-gateway/ui-kit";

export function ReadinessPanel({
  bot,
  agentId,
  labels,
}: {
  bot: BotAccount;
  agentId?: string;
  labels?: DirectoryLabels;
}) {
  function location(scope: string) {
    const [chatId, topicId] = scope.split("/");
    if (!labels || !topicId) return null;
    return (
      <>
        <span className="block">{labels.group(chatId)}</span>
        {topicId === "all" ? "All topics" : labels.topic(chatId, topicId)}
      </>
    );
  }
  const [report, set] = useState<Readiness>();
  const [state, status] = useState<"idle" | "checking" | "error">("idle");
  async function run() {
    status("checking");
    set(undefined);
    try {
      const result = agentId
        ? await client.checkConnection(agentId, bot.botId)
        : await client.checkBot(bot.botId);
      if (result.revision !== bot.revision) throw Error();
      set(result);
      status("idle");
    } catch {
      status("error");
    }
  }
  return (
    <section className="@container grid min-w-0 gap-2 border-y py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-medium">
          <Activity size={17} className="text-primary" />
          {agentId ? "Connection readiness" : "Bot readiness"}
        </h2>
        {state !== "error" && (
          <Button size="sm" variant="outline" disabled={state === "checking"} onClick={run}>
            {state === "checking" ? "Checking…" : "Check readiness"}
          </Button>
        )}
      </div>
      {state === "error" && (
        <LoadFailure retry={run}>
          Could not verify the saved settings. Refresh and retry.
        </LoadFailure>
      )}
      {report && (
        <>
          <p className="text-xs text-muted-foreground">
            <span className="block">Revision {report.revision}</span>
            <time dateTime={new Date(report.checkedAt).toISOString()}>
              {new Date(report.checkedAt).toLocaleString()}
            </time>
          </p>
          <dl className="divide-y">
            {report.results
              .filter((r) => !agentId || !r.agentId || r.agentId === agentId)
              .map((r) => (
                <div
                  key={r.checkId + r.scope + r.agentId}
                  className="grid grid-cols-1 gap-2 py-2 @lg:grid-cols-[10rem_minmax(0,1fr)]"
                >
                  <dt className="grid justify-items-start font-medium capitalize">
                    {r.checkId.replaceAll("_", " ")}
                    <Badge
                      variant="dot"
                      tone={
                        r.status === "ready"
                          ? "success"
                          : r.status === "blocked"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {r.status}
                    </Badge>
                  </dt>
                  <dd className="wrap-anywhere">
                    {r.message}
                    <span className="block text-xs text-muted-foreground">{location(r.scope)}</span>
                  </dd>
                </div>
              ))}
          </dl>
        </>
      )}
    </section>
  );
}

export type DirectoryTarget = { kind: DirectoryEntry["kind"]; chatId?: string };
type DialogProps = {
  bots: BotAccount[];
  target: DirectoryTarget;
  onClose: () => void;
  onSave: (item: DirectoryEntry) => void;
  returnFocus?: () => void;
};
export function DirectoryDialog({ bots, target, onClose, onSave, returnFocus }: DialogProps) {
  const [bot, choose] = useState<BotAccount | undefined>(() =>
    bots.length === 1 ? bots[0] : undefined,
  );
  const [saving, setSaving] = useState(false);
  const [attempt, retry] = useState(0);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!saving}
        onCloseAutoFocus={(e) => {
          if (returnFocus) {
            e.preventDefault();
            returnFocus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Add {target.kind}</DialogTitle>
          <DialogDescription>
            Save this {target.kind} for all Telegram bots on this gateway. Access rules stay
            unchanged.
          </DialogDescription>
        </DialogHeader>
        {bot ? (
          <DirectoryCommand
            key={attempt}
            bot={bot}
            target={target}
            onClose={onClose}
            onSave={onSave}
            setSaving={setSaving}
            retry={() => retry((v) => v + 1)}
          />
        ) : (
          <>
            <label className="grid gap-1.5 font-medium">
              Telegram bot
              <Select
                label="Telegram bot"
                placeholder="Choose a bot"
                options={bots.map((b) => ({
                  value: b.botId,
                  label: "@" + b.identity.usernames[0],
                }))}
                onChange={(id) => choose(bots.find((b) => b.botId === id))}
              />
            </label>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DirectoryCommand({
  bot,
  target,
  onClose,
  onSave,
  setSaving,
  retry,
}: Pick<DialogProps, "target" | "onClose" | "onSave"> & {
  bot: BotAccount;
  setSaving: (v: boolean) => void;
  retry: () => void;
}) {
  const { botId, revision } = bot,
    { kind, chatId } = target;
  const [match, found] = useState<DirectoryDiscovery>();
  const [command, display] = useState("");
  const [copy, setCopy] = useState("Copy command");
  const [busy, pending] = useState(true);
  const [error, fail] = useState("");
  const [checked, markChecked] = useState(false);
  const live = useRef<string | undefined>(undefined);
  useEffect(() => {
    let disposed = false;
    const cancel = (id: string) =>
      void client.cancelDirectoryDiscovery(botId, id).catch(() => undefined);
    async function start() {
      try {
        if (disposed) return;
        const { command, ...d } = await client.startDirectoryDiscovery(
          botId,
          kind === "topic" ? { kind, revision, chatId } : { kind, revision },
        );
        if (disposed) {
          cancel(d.id);
          return;
        }
        if (
          d.botId !== botId ||
          d.kind !== kind ||
          d.revision !== revision ||
          d.chatId !== (chatId ?? null)
        )
          throw Error();
        live.current = d.id;
        found(d);
        display(command);
      } catch (e) {
        if (!disposed)
          fail(e instanceof ManagementError ? e.message : "Could not start detection. Try again.");
      } finally {
        if (!disposed) pending(false);
      }
    }
    void Promise.resolve().then(start);
    return () => {
      disposed = true;
      if (live.current) cancel(live.current);
      live.current = undefined;
    };
  }, [botId, revision, kind, chatId]);
  useEffect(() => {
    if (!match || !["waiting", "matched"].includes(match.state)) return;
    const timer = setTimeout(
      () => {
        if (live.current !== match.id) return;
        found({ ...match, state: "expired", candidate: null });
        display("");
      },
      Math.max(0, match.expires - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [match]);
  const candidate = match?.state === "matched" ? match.candidate : null;
  async function check() {
    if (!match || busy) return;
    pending(true);
    fail("");
    try {
      const d = await client.getDirectoryDiscovery(botId, match.id);
      if (live.current !== match.id) return;
      if (
        d.id !== match.id ||
        d.botId !== botId ||
        d.kind !== kind ||
        d.revision !== revision ||
        d.chatId !== (chatId ?? null) ||
        (d.candidate &&
          (d.candidate.kind !== kind ||
            (chatId && (d.candidate.kind !== "topic" || d.candidate.chatId !== chatId))))
      )
        throw Error();
      found(d);
      markChecked(true);
      if (d.state !== "waiting") display("");
      if (d.state !== "waiting" && d.state !== "matched") live.current = undefined;
    } catch {
      fail("Could not check for a match. Try again.");
    } finally {
      pending(false);
    }
  }
  async function save() {
    if (!match || !candidate || busy) return;
    pending(true);
    setSaving(true);
    fail("");
    try {
      const result = await client.confirmDirectoryDiscovery(botId, match.id, revision);
      if (live.current !== match.id) return;
      live.current = undefined;
      onSave(result);
    } catch (e) {
      fail(
        e instanceof ManagementError
          ? e.message
          : "Could not confirm the save. Check Users & Groups before retrying.",
      );
      found({ ...match, state: "cancelled", candidate: null });
    } finally {
      setSaving(false);
      pending(false);
    }
  }
  return (
    <>
      <p className="wrap-anywhere">
        Use <strong>@{bot.identity.usernames[0]}</strong>{" "}
        {kind === "user"
          ? "in a private chat"
          : kind === "group"
            ? "in the intended group"
            : "in the exact forum topic"}
        {chatId && (
          <>
            {" "}
            in group <code>{chatId}</code>
          </>
        )}
        .
      </p>
      {command && (
        <div className="grid gap-2">
          <p>Send this command before {new Date(match!.expires).toLocaleTimeString()}.</p>
          <code className="rounded-md bg-muted p-2.5 break-all select-all">{command}</code>
          <Button
            className="justify-self-start"
            variant="outline"
            size="sm"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(command);
                setCopy("Copied");
              } catch {
                setCopy("Select the command to copy");
              }
            }}
          >
            {copy}
          </Button>
          {checked && <p role="status">No match yet. Send the command and check again.</p>}
        </div>
      )}
      {candidate && (
        <div className="grid gap-2 rounded-md bg-muted p-2.5 wrap-anywhere">
          <p>Check the name and ID before saving.</p>
          {candidate.kind === "topic" && (
            <p>
              <span className="block">Group</span>
              {candidate.groupName} <code>{candidate.chatId}</code>
            </p>
          )}
          <strong>
            {candidate.name}{" "}
            <code>
              {candidate.kind === "user"
                ? candidate.userId
                : candidate.kind === "group"
                  ? candidate.chatId
                  : candidate.topicId}
            </code>
          </strong>
        </div>
      )}
      {match?.state === "expired" && <Alert>Command expired. Retry to get a new command.</Alert>}
      {!error && match?.state === "cancelled" && (
        <Alert>Detection cancelled. Reload the bot and try again.</Alert>
      )}
      {error && <Alert>{error}</Alert>}
      <DialogFooter>
        <Button variant="outline" disabled={busy && !!candidate} onClick={onClose}>
          Cancel
        </Button>
        {busy ? (
          <span role="status">Working…</span>
        ) : candidate ? (
          <Button onClick={save}>Save {kind}</Button>
        ) : command ? (
          <Button onClick={check}>Check for match</Button>
        ) : (
          <Button onClick={retry}>Retry</Button>
        )}
      </DialogFooter>
    </>
  );
}
