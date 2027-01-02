import { useEffect, useRef, useState } from "react";
import { blankSelection, ModelFields } from "./model-fields";
import { modelSelection } from "../provider-contract";
import {
  piId,
  hostPath,
  instructions,
  type Instructions,
  type RuntimeList,
  RuntimeError,
} from "@agent-gateway/protocol";
import { client, ManagementError } from "../client";
import { listLabels } from "./list-labels";
import { LoadFailure } from "./loading";
import type { Daemon } from "../contract";
import { name as nameRule } from "../contract";
import { runtimeLabel } from "./runtime-label";
import { workspaceLabel } from "./workspace";
import { type Agent, changedBinding } from "../resources";
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldSkeleton,
  Input,
  Select,
  Textarea,
} from "@agent-gateway/ui-kit";

export type AgentAction = { kind: "add" } | { kind: "edit" | "delete"; agent: Agent };
type Props = {
  action: AgentAction;
  daemons?: Daemon[];
  refresh: () => void;
  close: () => void;
  onDeleted?: () => void;
};
const field = "grid grid-cols-1 gap-1.5 font-medium";
export function AgentDialog({ action, daemons, refresh, close, onDeleted }: Props) {
  const agent = action.kind === "add" ? undefined : action.agent;
  const deleting = action.kind === "delete";
  const [name, setName] = useState(agent?.name ?? "");
  const [daemonId, setHost] = useState(agent?.daemonId ?? "");
  const [runtimeId, setRuntime] = useState(agent?.runtimeId ?? "");
  const initialPath = agent?.workspace === "scratch" ? null : (agent?.workspace ?? null);
  const [path, setPath] = useState(initialPath);
  const workspace = path ?? "scratch";
  const [binding, setBinding] = useState(!agent);
  const hostNames = listLabels(daemons?.map((d) => [d.daemonId, d.name] as const) ?? []);
  const host = daemons?.find((d) => d.daemonId === daemonId);
  const [runtimes, setRuntimes] = useState<RuntimeList["runtimes"]>();
  const [selection, setSelection] = useState(agent?.modelSelection ?? blankSelection);
  const [validModel, setValidModel] = useState(false);
  const [text, setText] = useState(agent?.instructions?.text ?? "");
  const [mode, setMode] = useState<Instructions["mode"]>(agent?.instructions?.mode ?? "append");
  const [checking, setChecking] = useState(false);
  const checkSequence = useRef(0);
  const pi = runtimeId === piId;
  const runtime = runtimes?.find((r) => r.runtimeId === runtimeId);
  const modes = pi
    ? ["append", "replace"]
    : runtime?.lastCheck?.status === "passed"
      ? runtime.lastCheck.instructionModes
      : undefined;
  const context = modes?.length === 0;
  const appendOnly = modes?.length === 1;
  function chooseRuntime(id: string) {
    setRuntime(id);
    setSelection(blankSelection);
    setValidModel(false);
    setMode("append");
    if (!id) setPath(null);
    setError("");
  }
  async function check() {
    const token = ++checkSequence.current;
    setChecking(true);
    setError("");
    try {
      const reply = await client.runtimes(daemonId, "runtimes.check", { runtimeId });
      if (token === checkSequence.current)
        setRuntimes((list) =>
          list?.map((r) =>
            r.runtimeId === runtimeId
              ? {
                  ...r,
                  lastCheck: { status: "passed", instructionModes: reply.check.instructionModes },
                }
              : r,
          ),
        );
    } catch (e) {
      if (token === checkSequence.current)
        setError(e instanceof RuntimeError ? e.message : "Runtime check failed.");
    } finally {
      if (token === checkSequence.current) setChecking(false);
    }
  }
  useEffect(() => {
    setChecking(false);
    return () => {
      checkSequence.current++;
    };
  }, [daemonId, runtimeId, host?.state, binding]);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submitted = useRef(false);
  const [trigger] = useState(() => document.activeElement);
  useEffect(() => {
    setRuntimes(undefined);
    setLoadError("");
    if (deleting || host?.state !== "online" || (!binding && !agent?.available)) return;
    let active = true;
    client.runtimes(daemonId, "runtimes.list", {}).then(
      (result) => {
        if (!active) return;
        const ids = result.runtimes.map((r) => r.runtimeId);
        setRuntimes(result.runtimes);
        if (binding) setRuntime((current) => (ids.includes(current) ? current : ""));
        refresh();
      },
      (e) => {
        if (active)
          setLoadError(e instanceof RuntimeError ? e.message : "Could not load runtimes.");
      },
    );
    return () => {
      active = false;
    };
  }, [binding, daemonId, host?.state, attempt, refresh, deleting, agent?.available]);
  const environment = pi
    ? { daemonId, runtimeId: piId as typeof piId, workspace, modelSelection: selection }
    : { daemonId, runtimeId, workspace };
  const move = agent && binding && changedBinding(agent, environment);
  const validWorkspace = path === null || hostPath.safeParse(path).success;
  const workspaceError = !!path && !validWorkspace;
  const instruction = text.trim() ? { mode: context ? ("append" as const) : mode, text } : null;
  const changed = JSON.stringify(instruction) !== JSON.stringify(agent?.instructions ?? null);
  const modelChanged = pi && JSON.stringify(selection) !== JSON.stringify(agent?.modelSelection);
  const valid =
    deleting ||
    (!checking &&
      nameRule.safeParse(name).success &&
      (!instruction ||
        (instructions.safeParse(instruction).success &&
          !(appendOnly && instruction.mode === "replace"))) &&
      (!pi ||
        (!modelChanged && !binding) ||
        (validModel && modelSelection.safeParse(selection).success)) &&
      (!binding || (host?.state === "online" && !!runtime && validWorkspace)));
  const title = deleting ? "Delete agent" : agent ? "Edit agent" : "Add agent";
  async function submit() {
    if (submitted.current || !valid) return;
    submitted.current = true;
    setPending(true);
    setError("");
    try {
      const fields = { name, ...(changed && { instructions: instruction }) };
      if (!agent) await client.createAgent({ ...fields, ...environment });
      else if (deleting) {
        await client.deleteAgent(agent.agentId);
        onDeleted?.();
      } else
        await client.editAgent(
          agent.agentId,
          move || (binding && !agent.available)
            ? { ...fields, ...environment }
            : { ...fields, ...(modelChanged && { modelSelection: selection }) },
        );
      close();
    } catch (e) {
      setError(
        e instanceof ManagementError || e instanceof RuntimeError
          ? e.message
          : "Could not confirm the change. Review the agent list before retrying.",
      );
    } finally {
      refresh();
      setPending(false);
      submitted.current = false;
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitted.current) close();
      }}
    >
      <DialogContent
        {...(!deleting && { "aria-describedby": undefined })}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
        showCloseButton={!pending}
        onCloseAutoFocus={() => {
          if (trigger instanceof HTMLElement) trigger.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {title}
            {deleting ? "?" : ""}
          </DialogTitle>
          {deleting && (
            <DialogDescription>
              This agent will be unavailable for new chats. Chat history stays in Chats.
            </DialogDescription>
          )}
        </DialogHeader>
        <form
          className="grid grid-cols-1 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {deleting && agent ? (
            <div className="grid gap-1 rounded-md border bg-muted p-3 wrap-anywhere">
              <strong>{agent.name}</strong>
              <code className="text-xs">{agent.agentId}</code>
              <p>
                {agent.writableChatCount} of {agent.chatCount}{" "}
                {agent.chatCount === 1 ? "chat" : "chats"} will become permanently read-only.
              </p>
            </div>
          ) : (
            <>
              <label className={field}>
                Agent name
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={128}
                  placeholder="Developer"
                  required
                />
              </label>
              {agent && (
                <div className="grid gap-2 rounded-md border bg-muted/50 p-3 text-xs wrap-anywhere">
                  {!binding && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      <span>{runtimeLabel(agent.runtimeId)}</span>
                      <code>{workspaceLabel(agent.workspace)}</code>
                    </div>
                  )}
                  {!agent.available && (
                    <p className="text-amber-800">
                      The {agent.unavailableReason === "daemon_deleted" ? "daemon" : "runtime"} was
                      removed. Rebind to start new chats. Earlier chats stay read-only.
                    </p>
                  )}
                  <Button
                    className="justify-self-start"
                    variant="outline"
                    type="button"
                    size="sm"
                    onClick={() => {
                      setBinding(!binding);
                      setHost(agent.daemonId);
                      setRuntime(agent.runtimeId);
                      setPath(initialPath);
                      setSelection(agent.modelSelection ?? blankSelection);
                      setMode(agent.instructions?.mode ?? "append");
                    }}
                  >
                    {binding
                      ? "Keep current binding"
                      : agent.available
                        ? "Change environment"
                        : "Rebind"}
                  </Button>
                </div>
              )}
              {binding && (
                <>
                  <label className={field}>
                    Daemon
                    {!daemons ? (
                      <FieldSkeleton label="daemons" />
                    ) : (
                      <Select
                        label="Daemon"
                        placeholder="Select a daemon"
                        disabled={pending}
                        value={daemonId}
                        options={daemons.map((d) => ({
                          value: d.daemonId,
                          label: hostNames.get(d.daemonId)!,
                          detail: d.state,
                        }))}
                        onChange={(next) => {
                          setHost(next);
                          setRuntimes(undefined);
                          chooseRuntime("");
                        }}
                      />
                    )}
                  </label>
                  <label className={field}>
                    Runtime
                    {host?.state === "online" && !runtimes && !loadError ? (
                      <FieldSkeleton label="runtimes" />
                    ) : (
                      <Select
                        label="Runtime"
                        placeholder="Select a runtime"
                        disabled={pending}
                        value={runtimeId}
                        options={(runtimes ?? []).map(({ runtimeId: id }) => ({
                          value: id,
                          label: runtimeLabel(id),
                        }))}
                        onChange={chooseRuntime}
                      />
                    )}
                  </label>
                  <div className="empty:hidden text-sm text-muted-foreground">
                    {daemons?.length === 0 ? (
                      "Add a daemon first."
                    ) : !daemons || !daemonId ? null : host?.state !== "online" ? (
                      "This host is offline or unavailable. Choose a connected daemon."
                    ) : loadError ? (
                      <LoadFailure retry={() => setAttempt((n) => n + 1)}>{loadError}</LoadFailure>
                    ) : runtimes?.length === 0 ? (
                      "No runtimes configured. Add one under Daemons."
                    ) : null}
                  </div>
                  <label className={field}>
                    Workspace
                    <Select
                      label="Workspace"
                      disabled={pending}
                      showTitle={false}
                      value={path === null ? "none" : "host"}
                      options={[
                        { value: "none", label: "None" },
                        { value: "host", label: "Host path" },
                      ]}
                      onChange={(mode) => setPath(mode === "none" ? null : "")}
                    />
                  </label>
                  {path !== null && (
                    <>
                      <Input
                        aria-label="Host path"
                        aria-invalid={workspaceError}
                        aria-describedby={workspaceError ? "workspace-error" : undefined}
                        placeholder="/srv/app"
                        value={path}
                        maxLength={16384}
                        onChange={(e) => setPath(e.target.value)}
                        required
                      />
                      {workspaceError && (
                        <Alert id="workspace-error" tone="danger">
                          Use an absolute path without control characters.
                        </Alert>
                      )}
                    </>
                  )}
                  {move && agent.available && (
                    <Alert tone="warning">
                      {agent.writableChatCount} {agent.writableChatCount === 1 ? "chat" : "chats"}{" "}
                      will become permanently read-only, including any archived chats.
                    </Alert>
                  )}
                </>
              )}
              {pi && (
                <ModelFields
                  key={daemonId + String(binding)}
                  daemonId={daemonId}
                  value={selection}
                  change={setSelection}
                  validate={setValidModel}
                />
              )}
              <label className={field}>
                Instructions
                <Textarea
                  rows={4}
                  maxLength={16384}
                  placeholder="Optional"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
              {runtimeId &&
                (context ? (
                  <p className="text-xs text-muted-foreground">
                    Sent as context with the first message of each session.
                  </p>
                ) : modes ? (
                  <label className={field}>
                    Instruction mode
                    <Select
                      label="Instruction mode"
                      value={mode}
                      onChange={setMode}
                      options={[
                        { value: "append", label: "Append" },
                        {
                          value: "replace",
                          label: appendOnly ? "Replace (unsupported)" : "Replace",
                          disabled: appendOnly,
                        },
                      ]}
                    />
                  </label>
                ) : (
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    Instruction support unknown.
                    {runtime && host?.state === "online" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={checking || pending}
                        onClick={() => void check()}
                      >
                        {checking ? "Checking…" : "Check"}
                      </Button>
                    )}
                  </div>
                ))}
            </>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={pending}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!valid || pending}
              className={deleting ? "bg-destructive text-white hover:bg-destructive/90" : ""}
            >
              {pending
                ? "Saving…"
                : deleting
                  ? "Delete agent"
                  : !agent
                    ? "Create agent"
                    : binding && !agent.available
                      ? "Rebind agent"
                      : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
