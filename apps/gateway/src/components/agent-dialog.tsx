import { useEffect, useRef, useState } from "react";
import { RuntimeError } from "@agent-gateway/protocol";
import { client, ManagementError } from "../client";
import { listLabels } from "./list-labels";
import { LoadFailure } from "./loading";
import type { Daemon } from "../contract";
import { name as nameRule } from "../contract";
import { type Agent, changedBinding, workspace as pathRule } from "../resources";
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
  const [workspace, setWorkspace] = useState(agent?.workspace ?? "");
  const [binding, setBinding] = useState(!agent);
  const host = daemons?.find((d) => d.daemonId === daemonId);
  const [runtimes, setRuntimes] = useState<string[]>();
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submitted = useRef(false);
  const [trigger] = useState(() => document.activeElement);
  useEffect(() => {
    setRuntimes(undefined);
    setLoadError("");
    if (!binding || host?.state !== "online") return;
    let active = true;
    client.runtimes(daemonId, "runtimes.list", {}).then(
      (result) => {
        if (!active) return;
        const ids = result.runtimes.map((r) => r.runtimeId);
        setRuntimes(ids);
        setRuntime((current) => (ids.includes(current) ? current : ""));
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
  }, [binding, daemonId, host?.state, attempt, refresh]);
  const environment = { daemonId, runtimeId, workspace };
  const move = agent && binding && changedBinding(agent, environment);
  const valid =
    nameRule.safeParse(name).success &&
    (!binding ||
      (host?.state === "online" &&
        runtimes?.includes(runtimeId) &&
        pathRule.safeParse(workspace).success));
  const title = deleting ? "Delete agent" : agent ? "Edit agent" : "Add agent";
  async function submit() {
    if (submitted.current || !valid) return;
    submitted.current = true;
    setPending(true);
    setError("");
    try {
      if (!agent) await client.createAgent({ name, ...environment });
      else if (deleting) {
        await client.deleteAgent(agent.agentId);
        onDeleted?.();
      } else
        await client.editAgent(
          agent.agentId,
          move || (binding && !agent.available) ? { name, ...environment } : { name },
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
        className="sm:max-w-md"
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
          <DialogDescription>
            {deleting
              ? "This agent will be unavailable for new chats. Chat history stays in Chats."
              : agent
                ? "Rename the agent or select a new environment."
                : "Choose a configured runtime and workspace on a connected daemon."}
          </DialogDescription>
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
                  <span>
                    {agent.runtimeId} · {agent.workspace}
                  </span>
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
                      setWorkspace(agent.workspace);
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
                        options={Array.from(
                          listLabels(daemons.map((d) => [d.daemonId, `${d.name} · ${d.state}`])),
                          ([value, label]) => ({ value, label }),
                        )}
                        onChange={(next) => {
                          setHost(next);
                          setRuntimes(undefined);
                          setRuntime("");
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
                        options={(runtimes ?? []).map((id) => ({ value: id, label: id }))}
                        onChange={setRuntime}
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
                    <Input
                      aria-invalid={!!workspace && !pathRule.safeParse(workspace).success}
                      aria-describedby="workspace-guidance"
                      placeholder="/srv/app"
                      value={workspace}
                      onChange={(e) => setWorkspace(e.target.value)}
                      required
                    />
                  </label>
                  <p id="workspace-guidance" className="-mt-1 text-xs text-muted-foreground">
                    Enter an absolute path on the daemon host. Saving starts no program.
                  </p>
                  {workspace && !pathRule.safeParse(workspace).success && (
                    <Alert tone="danger">
                      Use an absolute path starting with / and no control characters.
                    </Alert>
                  )}
                  {move && agent.available && (
                    <Alert tone="warning">
                      {agent.writableChatCount} {agent.writableChatCount === 1 ? "chat" : "chats"}{" "}
                      will become permanently read-only, including any archived chats.
                    </Alert>
                  )}
                </>
              )}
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
