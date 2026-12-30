import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Bot, Plus, RefreshCw } from "lucide-react";
import { AgentError, type AgentList, type Selection } from "@agent-gateway/protocol";
import { client } from "../client";
import type { Daemon } from "../contract";
import { Button } from "./ui/button";
import { AgentWizard } from "./agent-wizard";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";

type Action = { kind: "add" } | { kind: "replace" | "remove"; id: string };
type Outcome = "Checking" | "Passed" | AgentError;
function failure(error: unknown) {
  return error instanceof AgentError ? error : new AgentError("outcome_unknown");
}

const checkStyles = {
  Unchecked: "bg-slate-100 text-slate-600 ring-slate-200 before:bg-slate-400",
  Checking: "bg-blue-50 text-blue-800 ring-blue-200 before:bg-blue-500",
  Passed: "bg-emerald-50 text-emerald-800 ring-emerald-200/70 before:bg-emerald-500",
  Failed: "bg-red-50 text-red-800 ring-red-200 before:bg-red-500",
};

function CheckStatus({ agentId, value }: { agentId: string; value?: Outcome }) {
  const status = value instanceof AgentError ? "Failed" : (value ?? "Unchecked");
  return (
    <span
      role="status"
      aria-label={`ACP v1 check for ${agentId}`}
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset before:size-1.5 before:rounded-full ${checkStyles[status]}`}
    >
      {status}
    </span>
  );
}

export function Agents({ host, live, back }: { host: Daemon; live: boolean; back: () => void }) {
  const { daemonId, state } = host;
  const [list, setList] = useState<AgentList>();
  const [outcomes, setOutcomes] = useState(new Map<string, Outcome>());
  const [error, setError] = useState<AgentError>();
  const [busy, setBusy] = useState("");
  const [action, setAction] = useState<Action>();
  const locked = useRef(false);
  const mounted = useRef(true);
  const available = live && state === "online";

  async function refresh(saved?: { agentId: string; revision: string }) {
    setList(undefined);
    setError(undefined);
    setOutcomes(new Map());
    const current = await client.agents(daemonId, "agents.list", {});
    const results = new Map<string, Outcome>();
    // Older daemons only return the check in the save response.
    if (saved && saved.revision === current.revision) results.set(saved.agentId, "Passed");
    for (const { agentId, lastCheck } of current.agents) {
      if (lastCheck)
        results.set(
          agentId,
          lastCheck.status === "passed" ? "Passed" : new AgentError(lastCheck.code),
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
          "agent_not_found",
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
    if (available) void run("Loading agents", refresh);
    return () => {
      mounted.current = false;
    };
  }, [daemonId, available]);

  function verify(ids: string[]) {
    if (!list) return;
    void run("Checking", async () => {
      for (const agentId of ids) {
        if (!mounted.current) return;
        setOutcomes((previous) => new Map(previous).set(agentId, "Checking"));
        let value: Outcome;
        try {
          const reply = await client.agents(daemonId, "agents.check", { agentId });
          if (reply.revision !== list.revision) throw new AgentError("stale_revision");
          value = "Passed";
        } catch (problem) {
          const issue = failure(problem);
          if (
            [
              "stale_revision",
              "outcome_unknown",
              "daemon_unavailable",
              "agent_not_found",
              "unsupported_daemon",
            ].includes(issue.code)
          )
            throw issue;
          value = issue;
        }
        setOutcomes((previous) => new Map(previous).set(agentId, value));
      }
    });
  }
  function save(agentId: string, selection: Selection) {
    if (!list || !action) return;
    void run("Checking " + agentId, async () => {
      const saved = await client.agents(
        daemonId,
        action.kind === "add" ? "agents.add" : "agents.replace",
        { agentId, selection, revision: list.revision },
      );
      setAction(undefined);
      if (mounted.current) await refresh(saved);
    });
  }
  function remove(agentId: string) {
    if (!list) return;
    void run("Removing " + agentId, async () => {
      await client.agents(daemonId, "agents.remove", { agentId, revision: list.revision });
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
            <h1 className="text-2xl font-semibold tracking-tight sm:text-[30px]">Agents</h1>
            <p className="mt-2 font-medium">
              {host.name} <span className="ml-1 text-xs text-muted-foreground">{state}</span>
            </p>
            <p className="mt-1 font-mono text-xs text-muted-foreground">{daemonId}</p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="lg"
              disabled={!available || !!busy}
              onClick={() => run("Loading agents", refresh)}
            >
              <RefreshCw />
              Refresh
            </Button>
            <Button size="lg" disabled={!list || !!busy} onClick={() => setAction({ kind: "add" })}>
              <Plus />
              Add agent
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
          Agent controls will refresh when it connects.
        </p>
      )}
      {busy && busy !== "Checking" && <p role="status">{busy}…</p>}
      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
          {error.code} · {error.message}
        </p>
      )}
      {list && (
        <div className="divide-y rounded-xl border shadow-xs">
          <div className="flex items-center justify-between gap-2 bg-slate-50 px-4 py-3 rounded-t-xl">
            <h2 className="flex items-center gap-2 font-medium">
              Configured agents
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-slate-200/80 px-1.5 text-xs tabular-nums text-slate-700">
                {list.agents.length}
              </span>
            </h2>
            <Button
              size="sm"
              variant="outline"
              disabled={!list.agents.length || !!busy}
              onClick={() => verify(list.agents.map((a) => a.agentId))}
            >
              Check all
            </Button>
          </div>
          {!list.agents.length && (
            <div className="grid justify-items-center gap-2 px-4 py-14 text-center">
              <Bot className="mb-1 size-8 text-primary" />
              <h3 className="font-semibold">No agents configured</h3>
              <p className="text-muted-foreground">
                Add an installed program, a Registry entry or a custom command.
              </p>
            </div>
          )}
          {list.agents.map(({ agentId, command, source }) => {
            const outcome = outcomes.get(agentId);
            return (
              <div key={agentId} className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="min-w-0 flex-1 basis-60">
                  <h3 className="font-semibold">{agentId}</h3>
                  <p className="mt-1.5 font-mono text-xs text-muted-foreground">
                    {source &&
                      [source.registryId, source.version, source.distribution, "· "].join(" ")}
                    {command}
                  </p>
                  {outcome instanceof AgentError && (
                    <p role="alert" className="mt-1.5 text-xs text-destructive">
                      {outcome.code} · {outcome.message}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1 max-[360px]:gap-0 max-[360px]:[&_button]:px-1.5">
                  <div className="flex items-center gap-2">
                    <CheckStatus agentId={agentId} value={outcome} />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!busy}
                      onClick={() => verify([agentId])}
                    >
                      Check
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!!busy}
                    onClick={() => setAction({ kind: "replace", id: agentId })}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    disabled={!!busy}
                    onClick={() => setAction({ kind: "remove", id: agentId })}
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
                  Remove this profile from {host.name} ({daemonId}). Installed software and other
                  profiles stay on the host.
                </DialogDescription>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" disabled={!!busy} onClick={() => setAction(undefined)}>
                    Cancel
                  </Button>
                  <Button variant="destructive" disabled={!!busy} onClick={() => remove(action.id)}>
                    Remove profile
                  </Button>
                </div>
              </>
            ) : (
              <AgentWizard
                host={host}
                existing={list.agents.map((a) => a.agentId)}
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
