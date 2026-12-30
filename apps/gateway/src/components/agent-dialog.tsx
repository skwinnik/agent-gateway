import { useEffect, useRef, useState } from "react";
import { RuntimeError } from "@agent-gateway/protocol";
import { client, ManagementError } from "../client";
import type { Daemon } from "../contract";
import { name as nameRule } from "../contract";
import { type Agent, changedBinding, workspace as pathRule } from "../resources";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { FieldSkeleton } from "./loading";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

export type AgentAction = { kind: "add" } | { kind: "edit" | "delete"; agent: Agent };
type Props = { action: AgentAction; daemons?: Daemon[]; refresh: () => void; close: () => void };
const select =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-white px-2 font-normal disabled:bg-muted";
const field = "grid min-w-0 gap-1.5 font-medium";
export function AgentDialog({ action, daemons, refresh, close }: Props) {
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
      else if (deleting) await client.deleteAgent(agent.agentId);
      else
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
        className="max-h-[92svh] overflow-y-auto p-6 sm:max-w-md"
        showCloseButton={!pending}
      >
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">
            {title}
            {deleting ? "?" : ""}
          </DialogTitle>
          <DialogDescription>
            {deleting
              ? "This permanently removes the agent from new chats. Its name and history remain available for review."
              : agent
                ? "Rename the agent or select a new environment."
                : "Choose a configured runtime and workspace on a connected daemon."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {deleting && agent ? (
            <div className="grid gap-1 rounded-lg border bg-muted p-3 wrap-anywhere">
              <strong>{agent.name}</strong>
              <code className="text-xs">{agent.agentId}</code>
              <p>
                {agent.writableChatCount} of {agent.chatCount} chats will become permanently
                read-only.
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
                <div className="grid gap-2 rounded-lg border bg-muted/50 p-3 text-xs wrap-anywhere">
                  <code>{agent.agentId}</code>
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
                      <select
                        aria-label="Daemon"
                        className={select}
                        value={daemonId}
                        onChange={(e) => {
                          setHost(e.target.value);
                          setRuntimes(undefined);
                          setRuntime("");
                        }}
                      >
                        <option value="">Select a daemon</option>
                        {daemons.map((d) => (
                          <option value={d.daemonId} key={d.daemonId}>
                            {d.name} · {d.daemonId} ({d.state})
                          </option>
                        ))}
                      </select>
                    )}
                  </label>
                  <label className={field}>
                    Runtime
                    {host?.state === "online" && !runtimes && !loadError ? (
                      <FieldSkeleton label="runtimes" />
                    ) : (
                      <select
                        className={select}
                        aria-label="Runtime"
                        disabled={!runtimes?.length}
                        value={runtimeId}
                        onChange={(e) => setRuntime(e.target.value)}
                      >
                        <option value="">Select a runtime</option>
                        {runtimes?.map((id) => (
                          <option key={id}>{id}</option>
                        ))}
                      </select>
                    )}
                  </label>
                  <div className="empty:hidden text-sm text-muted-foreground">
                    {daemons?.length === 0 ? (
                      "Add a daemon first."
                    ) : !daemons || !daemonId ? null : host?.state !== "online" ? (
                      "This host is offline or unavailable. Choose a connected daemon."
                    ) : loadError ? (
                      <>
                        {loadError}{" "}
                        <Button
                          size="sm"
                          variant="outline"
                          type="button"
                          onClick={() => setAttempt((n) => n + 1)}
                        >
                          Retry
                        </Button>
                      </>
                    ) : runtimes?.length === 0 ? (
                      "No runtimes configured. Add one under Daemons."
                    ) : null}
                  </div>
                  <label className={field}>
                    Workspace
                    <Input
                      placeholder="/srv/app"
                      value={workspace}
                      onChange={(e) => setWorkspace(e.target.value)}
                      required
                    />
                  </label>
                  <p className="-mt-2 text-xs text-muted-foreground">
                    Enter an absolute path on the daemon host. Saving starts no program.
                  </p>
                  {workspace && !pathRule.safeParse(workspace).success && (
                    <p role="alert" className="text-destructive">
                      Use an absolute path starting with / and no control characters.
                    </p>
                  )}
                  {move && agent.available && (
                    <p className="rounded-lg bg-amber-50 p-3 text-amber-900" role="alert">
                      {agent.writableChatCount} {agent.writableChatCount === 1 ? "chat" : "chats"}{" "}
                      will become permanently read-only, including any archived chats.
                    </p>
                  )}
                </>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="-mx-6 -mb-6 px-6">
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
