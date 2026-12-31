import { useEffect, useRef, useState } from "react";
import { Activity, ScanSearch } from "lucide-react";
import { client, ManagementError } from "../client";
import type { Discovery, Readiness } from "../resources";
import type { Bot, Settings, Group } from "../telegram/policy";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";

export function ReadinessPanel({ bot }: { bot: Bot }) {
  const [report, set] = useState<Readiness>();
  const [state, status] = useState<"idle" | "checking" | "error">("idle");
  async function run() {
    status("checking");
    set(undefined);
    try {
      const result = await client.checkBot(bot.botId);
      if (result.revision !== bot.revision) throw Error();
      set(result);
      status("idle");
    } catch {
      status("error");
    }
  }
  return (
    <section className="grid gap-3 rounded-xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-semibold">
          <Activity size={17} className="text-primary" />
          Connection readiness
        </h2>
        <Button variant="outline" disabled={state === "checking"} onClick={run}>
          {state === "checking" ? "Checking…" : state === "error" ? "Retry" : "Check readiness"}
        </Button>
      </div>
      {state === "error" && (
        <p role="alert">Could not verify the saved settings. Refresh and retry.</p>
      )}
      {report && (
        <>
          <p className="text-xs text-muted-foreground">
            Revision {report.revision} · {new Date(report.checkedAt).toLocaleString()}
          </p>
          <dl className="divide-y">
            {report.results.map((r) => (
              <div
                key={r.checkId + r.scope}
                className="grid grid-cols-1 gap-2 py-3 sm:grid-cols-[10rem_1fr]"
              >
                <dt className="font-medium capitalize">
                  {r.checkId.replaceAll("_", " ")}
                  <span
                    className={
                      "block text-xs " +
                      (r.status === "ready"
                        ? "text-emerald-700"
                        : r.status === "blocked"
                          ? "text-destructive"
                          : "text-amber-900")
                    }
                  >
                    {r.status}
                  </span>
                </dt>
                <dd className="wrap-anywhere">
                  {r.message}
                  <code className="block text-xs text-muted-foreground">{r.scope}</code>
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}

type Kind = Discovery["kind"];
function preview(bot: Bot, match: Discovery, make: (id: string) => Group) {
  const s: Settings = structuredClone(bot.settings),
    c = match.candidate!;
  if (match.kind === "user") {
    if (!s.private.users.includes(c.id)) s.private.users.push(c.id);
    return {
      settings: s,
      summary: s.private.enabled
        ? "This user will have private access."
        : "Add this user to the list. Private chats stay disabled.",
    };
  }
  let g = s.groups.find((g) => g.chatId === c.id);
  if (!g) {
    g = make(c.id);
    s.groups.push(g);
  }
  if (match.kind === "topic" && !g.topics.some((t) => t.topicId === c.topicId))
    g.topics.push({ topicId: c.topicId! });
  const a = g.topics.find((t) => t.topicId === c.topicId)?.audience ?? g.audience;
  return {
    settings: s,
    summary:
      (match.kind === "topic"
        ? "Confirm this topic only. "
        : "Keep the group’s current topic selection. ") +
      "Allowed users · " +
      (a.kind === "everyone" ? "Everyone" : a.users.join(", ") || "Nobody"),
  };
}
export function Detect({
  bot,
  kind,
  disabled,
  reload,
  make,
}: {
  bot: Bot;
  kind: Kind;
  disabled: boolean;
  reload: () => Promise<void>;
  make: (id: string) => Group;
}) {
  const [open, show] = useState(false),
    [busy, pending] = useState(false);
  const [match, found] = useState<Discovery>(),
    [command, display] = useState(""),
    [error, fail] = useState("");
  const order = useRef(0);
  useEffect(
    () => () => {
      order.current++;
    },
    [],
  );
  async function begin() {
    const n = ++order.current;
    show(true);
    fail("");
    pending(true);
    try {
      const challenge = await client.startDiscovery(bot.botId, kind, bot.revision);
      if (n !== order.current) {
        void client.cancelDiscovery(bot.botId, challenge.id).catch(() => undefined);
        return;
      }
      display(challenge.command);
      found(challenge);
    } catch {
      fail("Could not start detection. Reload the bot and try again.");
    } finally {
      pending(false);
    }
  }
  async function inspect() {
    if (!match) return;
    const n = ++order.current;
    pending(true);
    fail("");
    try {
      const result = await client.getDiscovery(bot.botId, match.id);
      if (n !== order.current) return;
      if (result.id !== match.id || result.revision !== bot.revision || result.kind !== kind)
        throw Error();
      found(result);
      if (result.state !== "waiting") display("");
    } catch {
      fail("Cannot check this candidate. Retry or cancel.");
    } finally {
      pending(false);
    }
  }
  function close() {
    order.current++;
    if (match && ["waiting", "matched"].includes(match.state))
      void client.cancelDiscovery(bot.botId, match.id).catch(() => undefined);
    show(false);
    found(undefined);
    display("");
    fail("");
  }
  const plan =
    match?.candidate && match.state === "matched" ? preview(bot, match, make) : undefined;
  async function apply() {
    if (!plan || !match) return;
    pending(true);
    try {
      await client.editBot(bot.botId, {
        revision: match.revision,
        settings: plan.settings,
        discoveryId: match.id,
      });
      display("");
      found(undefined);
      show(false);
      await reload();
    } catch (e) {
      fail(
        e instanceof ManagementError
          ? e.message
          : "Cannot confirm this candidate. Check the latest settings.",
      );
    } finally {
      pending(false);
    }
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={disabled}
        title={disabled ? "Save or discard your edits first" : undefined}
        aria-label={"Detect " + kind + " from Telegram"}
        className="justify-self-start"
        onClick={begin}
      >
        <ScanSearch />
        Detect from Telegram · {kind}
      </Button>
      {open && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !busy) close();
          }}
        >
          <DialogContent className="grid-cols-1 p-6" showCloseButton={!busy}>
            <DialogHeader>
              <DialogTitle>Detect {kind} from Telegram</DialogTitle>
              <DialogDescription>
                Use @{bot.identity.usernames[0]} in the intended{" "}
                {kind === "user" ? "private chat" : kind}. Only confirm an identity you recognize.
              </DialogDescription>
            </DialogHeader>
            {command && (
              <>
                <p>
                  Send this one-time command before {new Date(match!.expires).toLocaleTimeString()}.
                </p>
                <code className="rounded-lg bg-muted p-3 break-all select-all">{command}</code>
              </>
            )}
            {plan && match?.candidate && (
              <div className="grid gap-2 rounded-lg bg-muted p-3 wrap-anywhere">
                <strong>
                  {match.candidate.name} · {match.candidate.id}
                </strong>
                {match.candidate.topicId && (
                  <p>
                    Topic · {match.candidate.topicName} {match.candidate.topicId}
                  </p>
                )}
                <p>{plan.summary}</p>
              </div>
            )}
            {match && !plan && <p role="status">Detection · {match.state}</p>}
            {error && <p role="alert">{error}</p>}
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={close}>
                Cancel
              </Button>
              {busy ? (
                <span role="status">Working…</span>
              ) : plan ? (
                <Button onClick={apply}>Confirm {kind}</Button>
              ) : match?.state === "waiting" ? (
                <Button onClick={inspect}>Check for match</Button>
              ) : (
                <Button onClick={begin}>Retry</Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
