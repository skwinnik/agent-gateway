import { useEffect, useRef, useState } from "react";
import { Terminal, Plus, RefreshCw, Pencil, Trash2 } from "lucide-react";
import { RuntimeError, type RuntimeList, type Selection } from "@agent-gateway/protocol";
import { client } from "../client";
import type { Daemon } from "../contract";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
} from "@agent-gateway/ui-kit";
import { LoadFailure, TableSkeleton } from "./loading";
import { runtimeLabel } from "./runtime-label";
import { RuntimeWizard } from "./runtime-wizard";

type Action = ({ kind: "add" } | { kind: "replace" | "remove"; id: string }) & {
  trigger: HTMLButtonElement;
};
type Outcome = "Checking" | "Ready" | RuntimeError;
function failure(error: unknown) {
  return error instanceof RuntimeError ? error : new RuntimeError("outcome_unknown");
}

const checkTones = {
  Unknown: "neutral",
  Checking: "info",
  Ready: "success",
  Error: "danger",
} as const;

function CheckStatus({
  runtimeId,
  value,
  disabled,
  check,
}: {
  runtimeId: string;
  value?: Outcome;
  disabled: boolean;
  check: () => void;
}) {
  const status = value instanceof RuntimeError ? "Error" : (value ?? "Unknown");
  const detail =
    value instanceof RuntimeError
      ? `${value.message} Error code ${value.code}.`
      : value === "Ready"
        ? "Passed the ACP v1 compatibility check."
        : value === "Checking"
          ? "Checking ACP v1 compatibility."
          : "No current check result.";
  return (
    <div role="status" aria-label={`ACP v1 check for ${runtimeLabel(runtimeId)}`}>
      <Tooltip asChild content={`${detail} Activate to run a check.`}>
        <Button
          size="sm"
          variant="outline"
          className="@xl:border-0 @xl:px-0 @xl:hover:underline"
          aria-label={`Check ${runtimeLabel(runtimeId)}. ${status}`}
          disabled={disabled}
          onClick={check}
        >
          <Badge variant="inline" tone={checkTones[status]}>
            {status}
          </Badge>
        </Button>
      </Tooltip>
    </div>
  );
}

export function Runtimes({ host, live }: { host: Daemon; live: boolean }) {
  const { daemonId, state } = host;
  const [list, setList] = useState<RuntimeList>();
  const [outcomes, setOutcomes] = useState(new Map<string, Outcome>());
  const [loadError, setLoadError] = useState<RuntimeError>();
  const [error, setError] = useState<RuntimeError>();
  const [busy, setBusy] = useState("");
  const [action, setAction] = useState<Action>();
  const locked = useRef(false);
  const mounted = useRef(true);
  const available = live && state === "online";

  async function refresh(saved?: { runtimeId: string; revision: string }) {
    setList(undefined);
    setLoadError(undefined);
    setOutcomes(new Map());
    let current: RuntimeList;
    try {
      current = await client.runtimes(daemonId, "runtimes.list", {});
    } catch (problem) {
      setLoadError(failure(problem));
      return;
    }
    const results = new Map<string, Outcome>();
    // Older daemons only return the check in the save response.
    if (saved && saved.revision === current.revision) results.set(saved.runtimeId, "Ready");
    for (const { runtimeId, lastCheck } of current.runtimes) {
      if (lastCheck)
        results.set(
          runtimeId,
          lastCheck.status === "passed" ? "Ready" : new RuntimeError(lastCheck.code),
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
          value = "Ready";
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
    <section className="grid min-w-0 content-start text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <h2 className="flex items-center gap-2 font-medium">
          Configured runtimes
          {list && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
              {list.runtimes.length}
            </span>
          )}
        </h2>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {list && (
            <Button
              variant="outline"
              disabled={!list.runtimes.length || !!busy}
              onClick={() => verify(list.runtimes.map((a) => a.runtimeId))}
            >
              Check all
            </Button>
          )}
          <Button
            variant="outline"
            disabled={!available || !!busy}
            onClick={() => run("Loading runtimes", refresh)}
          >
            <RefreshCw />
            Refresh
          </Button>
          <Button
            disabled={!list || !!busy}
            onClick={(event) => setAction({ trigger: event.currentTarget, kind: "add" })}
          >
            <Plus />
            Add runtime
          </Button>
        </div>
      </div>
      {!available && (
        <p role="status" className="mx-4 my-2 rounded-md border bg-muted p-3">
          {!live
            ? "Waiting for live updates."
            : state === "pending"
              ? "Waiting for this host to register."
              : "This host is offline."}{" "}
          Runtime controls will refresh when it connects.
        </p>
      )}
      {available && !list && !loadError && !error && <TableSkeleton label="runtimes" />}
      {list && busy && busy !== "Checking" && busy !== "Loading runtimes" && (
        <p role="status">{busy}…</p>
      )}
      {loadError && (
        <LoadFailure retry={() => run("Loading runtimes", refresh)}>
          {loadError.message}
          <code className="block text-xs">{loadError.code}</code>
        </LoadFailure>
      )}
      {error && (
        <Alert className="mx-4 my-2 rounded-md border border-red-200 bg-red-50 p-3 text-destructive">
          {error.message}
          <code className="block text-xs">{error.code}</code>
        </Alert>
      )}
      {list && !list.runtimes.length && (
        <div className="grid justify-items-center gap-2 px-4 py-14 text-center">
          <Terminal className="mb-1 size-8 text-primary" />
          <h3 className="font-medium">No runtimes configured</h3>
          <p className="text-muted-foreground">
            Add an installed program, a Registry entry or a custom command.
          </p>
        </div>
      )}
      {!!list?.runtimes.length && (
        <Table aria-label="Configured runtimes" className="table-fixed @max-xl:block">
          <TableHeader className="@max-xl:sr-only">
            <TableRow>
              <TableHead className="w-[28%]">Runtime</TableHead>
              <TableHead>Command</TableHead>
              <TableHead className="w-36">Status</TableHead>
              <TableHead className="w-28 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="@max-xl:block">
            {list.runtimes.map((runtime) => {
              const { runtimeId } = runtime;
              return (
                <TableRow
                  key={runtimeId}
                  className="@max-xl:grid @max-xl:grid-cols-[minmax(0,1fr)_6rem_4.25rem] @max-xl:items-center @max-xl:gap-x-2 @max-xl:px-4 @max-xl:py-2 @max-xl:[&_td]:h-auto @max-xl:[&_td]:p-0"
                >
                  <TableCell className="font-medium">{runtimeLabel(runtimeId)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground @max-xl:col-span-full @max-xl:row-start-2">
                    {"builtin" in runtime ? (
                      <span className="@max-xl:hidden">—</span>
                    ) : (
                      <div className="grid min-w-0 grid-cols-1 gap-0.5">
                        <code>{runtime.command}</code>
                        {runtime.source && (
                          <div className="flex flex-wrap gap-x-2">
                            <span>{runtime.source.registryId}</span>
                            <span>{runtime.source.version}</span>
                            <span>{runtime.source.distribution}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <CheckStatus
                      runtimeId={runtimeId}
                      value={outcomes.get(runtimeId)}
                      disabled={!!busy}
                      check={() => verify([runtimeId])}
                    />
                  </TableCell>
                  <TableCell>
                    {!("builtin" in runtime) && (
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Edit runtime ${runtimeId}`}
                          disabled={!!busy}
                          onClick={(event) =>
                            setAction({
                              trigger: event.currentTarget,
                              kind: "replace",
                              id: runtimeId,
                            })
                          }
                        >
                          <Pencil />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove runtime ${runtimeId}`}
                          className="text-muted-foreground hover:text-destructive"
                          disabled={!!busy}
                          onClick={(event) =>
                            setAction({
                              trigger: event.currentTarget,
                              kind: "remove",
                              id: runtimeId,
                            })
                          }
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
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
            className="sm:max-w-xl"
            onCloseAutoFocus={() => action.trigger.focus()}
          >
            {action.kind === "remove" ? (
              <>
                <DialogTitle>Remove {action.id}?</DialogTitle>
                <DialogDescription>
                  Remove this runtime from {host.name} ({daemonId}). Installed software and other
                  runtimes stay on the host. Agents using this runtime will become unavailable and
                  their chats will become permanently read-only.
                </DialogDescription>
                <div className="flex flex-wrap justify-end gap-2">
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
