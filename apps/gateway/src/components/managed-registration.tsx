import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
} from "@agent-gateway/ui-kit";
import { client, ManagementError } from "../client";
import {
  startManaged,
  type BotAccount,
  type BotManagement,
  type ManagedRequest,
} from "../resources";

type Reference = Pick<ManagedRequest, "botId" | "requestId">;
type Props = {
  bots: BotAccount[];
  accounts: BotManagement[];
  refresh: () => Promise<void>;
  registered: (id: string) => Promise<void>;
  restoreFocus?: () => void;
};
export function useManagedRegistration(props: Props) {
  const [dialog, open] = useState<{ request?: Reference }>();
  const ready = props.accounts.filter((a) => a.status === "ready");
  const name = (id: string) =>
    "@" + (props.bots.find((b) => b.botId === id)?.identity.usernames[0] ?? "unavailable");
  return {
    name,
    canCreate: ready.length > 0,
    start: () => {
      if (ready.length) open({});
    },
    resume: (request: Reference) => open({ request }),
    dialog: dialog && (
      <RegistrationDialog
        {...props}
        initial={dialog.request}
        close={() => open(undefined)}
        options={ready.map((a) => ({ value: a.botId, label: name(a.botId) }))}
      />
    ),
  };
}

// Agent Integrations keeps its request actions alongside the manager picker.
export function ManagedRegistration(props: Props) {
  const { name, canCreate, start, resume, dialog } = useManagedRegistration(props);
  return (
    <>
      <Button variant="outline" disabled={!canCreate} onClick={start}>
        Create managed bot
      </Button>
      {props.accounts.flatMap(({ botId, requestIds }) =>
        requestIds.map((requestId, i) => (
          <Button
            key={requestId}
            variant="outline"
            className="h-auto min-h-8 max-w-full wrap-anywhere whitespace-normal"
            onClick={() => resume({ botId, requestId })}
          >
            <span>Review request {i + 1}</span> <span>{name(botId)}</span>
          </Button>
        )),
      )}
      {dialog}
    </>
  );
}

function RegistrationDialog({
  accounts,
  initial,
  close,
  refresh,
  registered,
  restoreFocus,
  options,
}: Props & {
  initial?: Reference;
  close: () => void;
  options: { label: string; value: string }[];
}) {
  const [manager, select] = useState(initial?.botId ?? options[0]?.value ?? "");
  const [name, setName] = useState(""),
    [username, setUsername] = useState("");
  const [ref, setRef] = useState(initial),
    [request, setRequest] = useState<ManagedRequest>();
  const [url, setUrl] = useState("");
  const [pending, busy] = useState(false),
    [error, fail] = useState(""),
    [offline, disconnected] = useState(false);
  const [attempt, retry] = useState(0);
  const account = accounts.find((a) => a.botId === manager);
  const live = request?.state === "waiting" || request?.state === "matched";
  const available =
    account?.status === "ready" && (!request || request.revision === account.revision);
  const input = { name, username, revision: account?.revision ?? 0 };
  const reload = useCallback(() => retry((n) => n + 1), []);
  useEffect(() => {
    if (!ref || pending || (!live && request)) return;
    let active = true,
      order = 0;
    async function read() {
      if (!ref) return;
      const n = ++order;
      try {
        const data = await client.getManagedRequest(ref.botId, ref.requestId);
        if (active && order === n) {
          setRequest(data);
          if (data.state !== "waiting" && data.state !== "matched") void refresh();
          disconnected(false);
        }
      } catch {
        if (active && order === n) disconnected(true);
      }
    }
    void read();
    const timer = setInterval(read, 3000);
    window.addEventListener("focus", read);
    window.addEventListener("online", read);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", read);
      window.removeEventListener("online", read);
    };
  }, [ref, pending, live, !!request, attempt, refresh]);
  async function submit(action: "start" | "cancel" | "confirm" | "continue") {
    if (pending) return;
    const origin = location.hash;
    busy(true);
    fail("");
    try {
      if (action === "start") {
        const created = await client.startManagedRequest(manager, input);
        setRef({ botId: manager, requestId: created.requestId });
        setRequest(created);
        setUrl(created.creationUrl);
        void refresh();
      } else if (request) {
        if (action === "cancel") {
          await client.cancelManagedRequest(manager, request.requestId);
          setRequest({ ...request, state: "cancelled", candidate: null });
          void refresh();
        } else {
          let id = request.registeredBotId;
          if (action === "confirm" && request.candidate) {
            const { telegramBotId, creatorUserId } = request.candidate;
            const result = await client.confirmManagedRequest(manager, request.requestId, {
              revision: request.revision,
              telegramBotId,
              creatorUserId,
            });
            id = result.botId;
            setRequest({ ...request, state: "confirmed", registeredBotId: id, candidate: null });
          }
          if (id && location.hash === origin) {
            await registered(id);
            close();
          }
        }
      }
    } catch (e) {
      fail(
        e instanceof ManagementError
          ? e.message
          : "Could not verify the result. Check the request before trying again.",
      );
      void refresh();
    } finally {
      busy(false);
    }
  }
  const candidate = request?.candidate;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !pending) close();
      }}
    >
      <DialogContent
        className="sm:max-w-md"
        showCloseButton={!pending}
        onCloseAutoFocus={initial ? undefined : restoreFocus}
      >
        <DialogHeader>
          <DialogTitle>Create managed bot</DialogTitle>
          <DialogDescription>
            Registration leaves the bot idle. The creator gets no agent access.
          </DialogDescription>
        </DialogHeader>
        {!ref ? (
          <div className="grid grid-cols-1 gap-3">
            <label className="grid gap-1.5 font-medium">
              Manager
              <Select
                label="Manager"
                options={options}
                value={manager}
                onChange={select}
                disabled={pending}
              />
            </label>
            <label className="grid gap-1.5 font-medium">
              Bot name
              <Input
                value={name}
                maxLength={128}
                disabled={pending}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="grid gap-1.5 font-medium">
              Bot username
              <Input
                value={username}
                maxLength={32}
                disabled={pending}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <p className="text-label text-muted-foreground">
              Use 1–64 characters for the name. For the username, use 5–32 letters A–Z, digits or
              underscores ending in bot. Keep this username in Telegram. If it changes beyond
              capitalization, add the bot by token instead.
            </p>
          </div>
        ) : request ? (
          <div className="grid gap-2 wrap-anywhere">
            <p className="font-medium">
              Requested @{request.username}
              <span className="block text-label text-muted-foreground">{request.state}</span>
            </p>
            {live && (
              <>
                <p>
                  Complete registration by {new Date(request.expiresAt).toLocaleTimeString()}.
                  Cancellation or expiry cannot undo creation in Telegram.
                </p>
                {!available && (
                  <Alert tone="warning">
                    Manager unavailable or changed. Check its status before continuing.
                  </Alert>
                )}
              </>
            )}
            {request.state === "waiting" && (
              <>
                {url && available ? (
                  <a
                    className="font-medium text-primary underline"
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open creation form in Telegram
                  </a>
                ) : (
                  <p>Use the original link or cancel and start again for a new link.</p>
                )}
                <p role="status">
                  Waiting for Telegram confirmation. A different username will not match. Use Add
                  bot with a token if it changed.
                </p>
              </>
            )}
            {candidate && (
              <div className="grid gap-2 rounded-md bg-muted p-2.5">
                <strong className="font-medium">Verify both identities before registering</strong>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  <dt>Bot</dt>
                  <dd>
                    {candidate.name}
                    <span className="block">@{candidate.username}</span>
                  </dd>
                  <dt>Bot ID</dt>
                  <dd>{candidate.telegramBotId}</dd>
                  <dt>Creator</dt>
                  <dd>{candidate.creatorName ?? "Name unavailable"}</dd>
                  <dt>Creator ID</dt>
                  <dd>{candidate.creatorUserId}</dd>
                </dl>
              </div>
            )}
            {request.state === "confirmed" && (
              <p role="status">Bot registered. Open the saved account to continue.</p>
            )}
            {!live && request.state !== "confirmed" && (
              <p role="status">
                Registration {request.state}. Close and start again when ready. Any bot created in
                Telegram still exists.
              </p>
            )}
          </div>
        ) : (
          <p role="status">Checking request…</p>
        )}
        {offline && (
          <Alert tone="warning">
            Cannot read the request. Check the manager and reconnect.{" "}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                reload();
                void refresh();
              }}
            >
              Retry
            </Button>
          </Alert>
        )}
        {error && (
          <Alert tone="danger">
            {request?.state === "confirmed"
              ? "Registration succeeded. Choose Continue to reload the saved account."
              : error}
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={close}>
            Close
          </Button>
          {!ref && (
            <Button
              disabled={pending || !available || !startManaged.safeParse(input).success}
              onClick={() => submit("start")}
            >
              Get creation link
            </Button>
          )}
          {live && (
            <Button
              variant="outline"
              disabled={pending || offline}
              onClick={() => submit("cancel")}
            >
              Cancel request
            </Button>
          )}
          {candidate && (
            <Button disabled={pending || offline || !available} onClick={() => submit("confirm")}>
              Register bot
            </Button>
          )}
          {request?.registeredBotId && (
            <Button disabled={pending} onClick={() => submit("continue")}>
              Continue
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
