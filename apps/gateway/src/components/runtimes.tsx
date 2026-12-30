import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Terminal, Plus, RefreshCw } from "lucide-react";
import { RuntimeError, type RuntimeList, type Selection } from "@agent-gateway/protocol";
import { client } from "../client";
import type { Daemon } from "../contract";
import { Button } from "./ui/button";
import { TableSkeleton } from "./loading";
import { RuntimeWizard } from "./runtime-wizard";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";

type Action = { kind: "add" } | { kind: "replace" | "remove"; id: string };
type Outcome = "Checking" | "Passed" | RuntimeError;
function failure(error: unknown) {
  return error instanceof RuntimeError ? error : new RuntimeError("outcome_unknown");
}

const checkStyles = {
  Unchecked: "bg-slate-100 text-slate-600 ring-slate-200 before:bg-slate-400",
  Checking: "bg-blue-50 text-blue-800 ring-blue-200 before:bg-blue-500",
  Passed: "bg-emerald-50 text-emerald-800 ring-emerald-200/70 before:bg-emerald-500",
  Failed: "bg-red-50 text-red-800 ring-red-200 before:bg-red-500",
};

function CheckStatus({ runtimeId, value }: { runtimeId: string; value?: Outcome }) {
  const status = value instanceof RuntimeError ? "Failed" : (value ?? "Unchecked");
  return (
    <span
      role="status"
      aria-label={`ACP v1 check for ${runtimeId}`}
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset before:size-1.5 before:rounded-full ${checkStyles[status]}`}
    >
      {status}
    </span>
  );
}

export function Runtimes({ host, live, back }: { host: Daemon; live: boolean; back: () => void }) {
  const { daemonId, state } = host;
  const [list, setList] = useState<RuntimeList>();
  const [outcomes, setOutcomes] = useState(new Map<string, Outcome>());
  const [error, setError] = useState<RuntimeError>();
  const [busy, setBusy] = useState("");
  const [action, setAction] = useState<Action>();
  const locked = useRef(false);
  const mounted = useRef(true);
  const available = live && state === "online";

  async function refresh(saved?: { runtimeId: string; revision: string }) {
    setList(undefined);
    setError(undefined);
    setOutcomes(new Map());
    const current = await client.runtimes(daemonId, "runtimes.list", {});
    const results = new Map<string, Outcome>();
    // Older daemons only return the check in the save response.
    if (saved && saved.revision === current.revision) results.set(saved.runtimeId, "Passed");
    for (const { runtimeId, lastCheck } of current.runtimes) {
      if (lastCheck)
        results.set(
          runtimeId,
          lastCheck.status === "passed" ? "Passed" : new RuntimeError(lastCheck.code),
        );
    }
    setOutcomes(results);
    setList(current);
  }
  async function run(label: string, work: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(label);
    setError(undefined);
    try {
      await work();
    } catch (problem) {
      const issue = failure(problem);
      setAction(undefined);
      setError(issue);
      if (
        [
          "stale_revision",
          "duplicate_id",
          "runtime_not_found",
          "outcome_unknown",
          "daemon_unavailable",
          "unsupported_daemon",
        ].includes(issue.code)
      )
        setList(undefined);
    } finally {
      locked.current = false;
      setBusy("");
    }
  }
  useEffect(() => {
    mounted.current = true;
    if (available) void run("Loading runtimes", refresh);
    return () => {
      mounted.current = false;
    };
  }, [daemonId, available]);

  function verify(ids: string[]) {
    if (!list) return;
    void run("Checking", async () => {
      for (const runtimeId of ids) {
        if (!mounted.current) return;
        setOutcomes((previous) => new Map(previous).set(runtimeId, "Checking"));
        let value: Outcome;
        try {
          const reply = await client.runtimes(daemonId, "runtimes.check", { runtimeId });
          if (reply.revision !== list.revision) throw new RuntimeError("stale_revision");
          value = "Passed";
        } catch (problem) {
          const issue = failure(problem);
          if (
            [
              "stale_revision",
              "outcome_unknown",
              "daemon_unavailable",
              "runtime_not_found",
              "unsupported_daemon",
            ].includes(issue.code)
          )
            throw issue;
          value = issue;
        }
        setOutcomes((previous) => new Map(previous).set(runtimeId, value));
      }
    });
  }
  function save(runtimeId: string, selection: Selection) {
    if (!list || !action) return;
    void run("Checking " + runtimeId, async () => {
      const saved = await client.runtimes(
        daemonId,
        action.kind === "add" ? "runtimes.add" : "runtimes.replace",
        { runtimeId, selection, revision: list.revision },
      );
      setAction(undefined);
      if (mounted.current) await refresh(saved);
    });
  }
  function remove(runtimeId: string) {
    if (!list) return;
    void run("Removing " + runtimeId, async () => {
      await client.runtimes(daemonId, "runtimes.remove", { runtimeId, revision: list.revision });
      setAction(undefined);
      if (mounted.current) await refresh();
    });
  }
  return (
    <section className="grid gap-6 text-sm wrap-anywhere">
      <div>
        <Button variant="link" className="mb-3 px-0" onClick={back}>
          <ArrowLeft />
          Daemons
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[30px]">Runtimes</h1>
            <p className="mt-2 font-medium">
              {host.name} <span className="ml-1 text-xs text-muted-foreground">{state}</span>
            </p>
            <p className="mt-1 font-mono text-xs text-muted-foreground">{daemonId}</p>
            <p className="mt-2 text-muted-foreground">
              Each runtime saves how this host starts an ACP program.
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="lg"
              disabled={!available || !!busy}
              onClick={() => run("Loading runtimes", refresh)}
            >
              <RefreshCw />
              Refresh
            </Button>
            <Button size="lg" disabled={!list || !!busy} onClick={() => setAction({ kind: "add" })}>
              <Plus />
              Add runtime
            </Button>
          </div>
        </div>
      </div>
      {!available && (
        <p role="status" className="rounded-lg border bg-muted p-5">
          {!live
            ? "Waiting for live updates."
            : state === "pending"
              ? "Waiting for this host to register."
              : "This host is offline."}{" "}
          Runtime controls will refresh when it connects.
        </p>
      )}
      {available && !list && !error && <TableSkeleton label="runtimes" />}
      {list && busy && busy !== "Checking" && busy !== "Loading runtimes" && (
        <p role="status">{busy}…</p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
          {error.code} · {error.message}
        </p>
      )}
      {list && (
        <div className="divide-y rounded-xl border shadow-xs">
          <div className="flex items-center justify-between gap-2 bg-slate-50 px-4 py-3 rounded-t-xl">
            <h2 className="flex items-center gap-2 font-medium">
              Configured runtimes
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-200/80 px-1.5 text-xs tabular-nums text-slate-700">
                {list.runtimes.length}
              </span>
            </h2>
            <Button
              size="sm"
              variant="outline"
              disabled={!list.runtimes.length || !!busy}
              onClick={() => verify(list.runtimes.map((a) => a.runtimeId))}
            >
              Check all
            </Button>
          </div>
          {!list.runtimes.length && (
            <div className="grid justify-items-center gap-2 px-4 py-14 text-center">
              <Terminal className="mb-1 size-8 text-primary" />
              <h3 className="font-semibold">No runtimes configured</h3>
              <p className="text-muted-foreground">
                Add an installed program, a Registry entry or a custom command.
              </p>
            </div>
          )}
          {list.runtimes.map(({ runtimeId, command, source }) => {
            const outcome = outcomes.get(runtimeId);
            return (
              <div
                key={runtimeId}
                className="flex flex-wrap items-center justify-between gap-4 p-4"
              >
                <div className="min-w-0 flex-1 basis-60">
                  <h3 className="font-semibold">{runtimeId}</h3>
                  <p className="mt-1.5 font-mono text-xs text-muted-foreground">
                    {source &&
                      [source.registryId, source.version, source.distribution, "· "].join(" ")}
                    {command}
                  </p>
                  {outcome instanceof RuntimeError && (
                    <p role="alert" className="mt-1.5 text-xs text-destructive">
                      {outcome.code} · {outcome.message}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1 max-[360px]:gap-0 max-[360px]:[&_button]:px-1.5">
                  <div className="flex items-center gap-2">
                    <CheckStatus runtimeId={runtimeId} value={outcome} />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!busy}
                      onClick={() => verify([runtimeId])}
                    >
                      Check
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!!busy}
                    onClick={() => setAction({ kind: "replace", id: runtimeId })}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    disabled={!!busy}
                    onClick={() => setAction({ kind: "remove", id: runtimeId })}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {action && list && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setAction(undefined);
          }}
        >
          <DialogContent
            showCloseButton={!busy}
            className="max-h-[92svh] max-w-[calc(100%-2rem)] overflow-y-auto p-5 wrap-anywhere shadow-xl sm:max-w-xl"
          >
            {action.kind === "remove" ? (
              <>
                <DialogTitle>Remove {action.id}?</DialogTitle>
                <DialogDescription>
                  Remove this runtime from {host.name} ({daemonId}). Installed software and other
                  runtimes stay on the host. Agents using this runtime will become unavailable and
                  their chats will become permanently read-only.
                </DialogDescription>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" disabled={!!busy} onClick={() => setAction(undefined)}>
                    Cancel
                  </Button>
                  <Button variant="destructive" disabled={!!busy} onClick={() => remove(action.id)}>
                    Remove runtime
                  </Button>
                </div>
              </>
            ) : (
              <RuntimeWizard
                host={host}
                existing={list.runtimes.map((a) => a.runtimeId)}
                replace={action.kind === "replace" ? action.id : undefined}
                busy={!!busy}
                save={save}
                cancel={() => setAction(undefined)}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
