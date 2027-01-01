import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, CircleCheck, Clock, Copy, Plus, Settings, Terminal } from "lucide-react";
import { client, DaemonNotFound } from "../client";
import { LoadFailure } from "./loading";
import { api, creation, type Created, type Creation, type Daemon } from "../contract";
import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Input,
  Radio,
  Textarea,
} from "@agent-gateway/ui-kit";

type Props = {
  daemons: Daemon[];
  live: boolean;
  refresh: () => void;
  onCreated: (id: string) => void;
};
type Step =
  | { kind: "form" }
  | { kind: "uncertain" }
  | { kind: "waiting"; created: Created }
  | { kind: "expired" | "registered" | "deleted"; daemonId: string };

export function AddDaemon(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="lg" className="gap-2 px-4">
          <Plus />
          Add daemon
        </Button>
      </DialogTrigger>
      {open && (
        <DialogContent className="max-h-[92svh] overflow-y-auto p-6 wrap-anywhere shadow-xl sm:max-w-lg">
          <Enrollment {...props} />
        </DialogContent>
      )}
    </Dialog>
  );
}

const modes = [
  {
    value: "run",
    title: "Run in foreground",
    description: "Keep a terminal or container running.",
    icon: Terminal,
  },
  {
    value: "setup",
    title: "Install as a service",
    description: "Start at desktop login on macOS or boot on Linux.",
    icon: Settings,
  },
] as const;

function Enrollment({ daemons, live, refresh, onCreated }: Props) {
  const [step, setStep] = useState<Step>({ kind: "form" });
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Creation["mode"]>("run");
  const [invalid, setInvalid] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [worktree, setWorktree] = useState<boolean | "loading" | "failed">(
    import.meta.env.DEV ? "loading" : false,
  );
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    setWorktree("loading");
    const controller = new AbortController();
    client
      .worktreeGateway(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setWorktree(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setWorktree("failed");
      });
    return () => controller.abort();
  }, [attempt]);
  const [sending, setSending] = useState(false);
  const submitted = useRef(false);
  const observed = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitted.current || typeof worktree !== "boolean") return;
    const input = creation.safeParse({ name, mode });
    if (!input.success) {
      setInvalid(true);
      return;
    }
    submitted.current = true;
    setSending(true);
    try {
      const created = await client.create(input.data);
      onCreated(created.daemonId);
      setStep({ kind: "waiting", created });
    } catch {
      setStep({ kind: "uncertain" });
      refresh();
    }
  }

  useEffect(() => {
    if (step.kind !== "waiting" && step.kind !== "expired") return;
    const daemonId = step.kind === "waiting" ? step.created.daemonId : step.daemonId;
    const record = daemons.find((item) => item.daemonId === daemonId);
    if (record) {
      observed.current = true;
      if (record.state !== "pending") setStep({ kind: "registered", daemonId });
      return;
    }
    if (observed.current) {
      setStep({ kind: "deleted", daemonId });
      return;
    }
    // The creation response can arrive before the first snapshot containing this ID.
    let current = true;
    void client.detail(daemonId).catch((error) => {
      if (current && error instanceof DaemonNotFound) setStep({ kind: "deleted", daemonId });
    });
    return () => {
      current = false;
    };
  }, [step, daemons]);

  useEffect(() => {
    if (step.kind !== "waiting") return;
    const { daemonId, expiresAt } = step.created;
    const timer = setTimeout(
      () => setStep({ kind: "expired", daemonId }),
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [step]);

  if (step.kind === "form")
    return (
      <>
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">Add daemon</DialogTitle>
          <DialogDescription>Choose how this host will connect to the gateway.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="mt-2 grid gap-5">
          <div>
            <label className="mb-2 block font-medium" htmlFor="daemon-name">
              Daemon name
            </label>
            <Input
              id="daemon-name"
              placeholder="Build Mac"
              autoComplete="off"
              className="h-10"
              value={name}
              disabled={sending}
              aria-invalid={invalid}
              onChange={(event) => {
                setName(event.target.value);
                setInvalid(false);
              }}
            />
            {invalid && (
              <Alert tone="danger" className="mt-2">
                Enter a nonblank name of up to 128 characters without control characters.
              </Alert>
            )}
          </div>
          {worktree === "loading" ? (
            <p role="status">Checking launch modes…</p>
          ) : worktree === "failed" ? (
            <LoadFailure retry={() => setAttempt((n) => n + 1)}>
              Could not load launch modes.
            </LoadFailure>
          ) : worktree ? (
            <p className="flex items-center gap-2 text-sm">
              <Terminal className="size-4" />
              Run in foreground
            </p>
          ) : (
            <fieldset className="grid gap-2" disabled={sending}>
              <legend className="mb-2 font-medium">Launch mode</legend>
              {modes.map(({ value, title, description, icon: Icon }) => (
                <label
                  key={value}
                  className="flex cursor-pointer items-center gap-3 rounded-lg border p-3.5 has-checked:border-primary has-checked:bg-blue-50/60 has-focus-visible:ring-2 has-focus-visible:ring-ring"
                >
                  <Icon className="size-5 shrink-0 text-muted-foreground" />
                  <span className="grow">
                    <span className="font-medium">
                      {title}{" "}
                      <code className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs">
                        {value}
                      </code>
                    </span>
                    <span className="mt-1 block text-[13px] text-muted-foreground">
                      {description}
                    </span>
                  </span>
                  <Radio
                    className="size-4"
                    name="mode"
                    value={value}
                    checked={mode === value}
                    onChange={() => setMode(value)}
                  />
                </label>
              ))}
            </fieldset>
          )}
          <DialogFooter className="-mx-6 -mb-6 px-6">
            <DialogClose asChild>
              <Button type="button" variant="outline" size="lg">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={sending || typeof worktree !== "boolean"} size="lg">
              {sending ? "Creating…" : "Create daemon"}
            </Button>
          </DialogFooter>
        </form>
      </>
    );

  if (step.kind === "waiting") return <Command created={step.created} live={live} />;
  if (step.kind === "deleted")
    return (
      <>
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">Daemon deleted</DialogTitle>
          <DialogDescription>
            {name} was deleted from this gateway. Its connection command is no longer valid.
          </DialogDescription>
        </DialogHeader>
        <DialogClose asChild>
          <Button className="justify-self-end">Done</Button>
        </DialogClose>
      </>
    );
  const registered = step.kind === "registered";
  const uncertain = step.kind === "uncertain";
  return (
    <>
      {registered && <CircleCheck className="size-8 text-emerald-600" />}
      <DialogHeader>
        <DialogTitle className="text-xl font-semibold">
          {registered
            ? "Daemon registered"
            : uncertain
              ? "Creation could not be confirmed"
              : "Command expired"}
        </DialogTitle>
        <DialogDescription>
          {registered ? (
            `${name} has registered with this gateway.`
          ) : uncertain ? (
            <>
              The request may have succeeded. Check the{" "}
              <a
                className="text-primary underline"
                href={api.list.path}
                target="_blank"
                rel="noopener noreferrer"
              >
                daemon records
              </a>{" "}
              for the new ID before trying again. A new request creates a duplicate.
            </>
          ) : (
            "The record is still pending. Request a replacement for this ID."
          )}
        </DialogDescription>
      </DialogHeader>
      {registered ? (
        <code className="break-all">{step.daemonId}</code>
      ) : (
        <div>
          {worktree ? "Run this in the gateway worktree" : "Run this on the gateway"}
          {uncertain ? " with the matching ID" : ""}.
          <code className="mt-2 block rounded-lg bg-muted p-3 break-all">
            {worktree ? "pnpm dev:gateway" : "gateway"} reconnect{" "}
            {uncertain ? "<id>" : step.daemonId} {mode}
          </code>
        </div>
      )}
      <DialogClose asChild>
        <Button className="justify-self-end">Done</Button>
      </DialogClose>
    </>
  );
}

function Command({ created, live }: { created: Created; live: boolean }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [feedback, setFeedback] = useState("");
  async function copy() {
    if (Date.now() >= Date.parse(created.expiresAt)) return;
    try {
      await navigator.clipboard.writeText(created.command);
      setFeedback("Copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      setFeedback("Command selected. Copy it manually.");
    }
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-xl font-semibold">Connect {created.name}</DialogTitle>
        <DialogDescription>
          Copy this single-use command before closing. The dashboard won’t show it again.
        </DialogDescription>
      </DialogHeader>
      <div className="grid min-w-0 gap-3">
        <Textarea
          ref={field}
          readOnly
          aria-label="Connection command"
          className="h-36 resize-none border-0 bg-slate-950 p-4 font-mono text-[13px] leading-5 break-all text-slate-50 selection:bg-blue-700"
          value={created.command}
          onFocus={(event) => event.target.select()}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="size-4" />
            Expires{" "}
            <time dateTime={created.expiresAt}>{new Date(created.expiresAt).toLocaleString()}</time>
          </span>
          <Button onClick={copy}>
            {feedback === "Copied" ? (
              <>
                <Check />
                Copied
              </>
            ) : (
              <>
                <Copy />
                Copy
              </>
            )}
          </Button>
        </div>
        {feedback && feedback !== "Copied" && <span role="status">{feedback}</span>}
      </div>
      <div className="min-w-0 border-t pt-4">
        <p className="flex items-center gap-2 font-medium" role="status">
          <span className="size-2 rounded-full bg-amber-500" />
          {live ? "Waiting for host" : "Updates interrupted. Reconnecting…"}
        </p>
      </div>
    </>
  );
}
