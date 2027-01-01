import { LoadFailure } from "./loading";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@agent-gateway/ui-kit";
import type { BotAccount, BotManagement } from "../resources";
import { client, ManagementError } from "../client";

export function ChangedUser({ account }: { account?: BotManagement }) {
  if (!account?.managedBy?.userChanged) return null;
  return (
    <Alert tone="warning">
      Telegram reported a different user ID ({account.managedBy.reportedUserId}). Connections are
      paused. Check the bot and review each audience before enabling access.
    </Alert>
  );
}

// Keep the warning in the initiating view even if the subsequent reads fail.
export function useRotationWarnings() {
  const [unconfirmed, setUnconfirmed] = useState<Record<string, string>>({});
  function report(bot: BotAccount, confirmed: boolean) {
    setUnconfirmed((previous) => {
      const next = { ...previous };
      if (confirmed) delete next[bot.botId];
      else next[bot.botId] = bot.identity.usernames[0];
      return next;
    });
  }
  const warnings = Object.entries(unconfirmed).map(([id, name]) => (
    <Alert key={id} tone="warning">
      Rotation unconfirmed for @{name}. Another rotation will revoke the current token, even if it
      was just issued.
    </Alert>
  ));
  return { report, warnings };
}

export function ManagedCredentials({
  report,
  bot,
  bots,
  accounts,
  reading,
  reload,
}: {
  bot: BotAccount;
  report: (bot: BotAccount, confirmed: boolean) => void;
  bots: BotAccount[];
  accounts?: BotManagement[];
  reading: boolean;
  reload: () => Promise<void>;
}) {
  const [dialog, show] = useState<{
    revision: number;
    managerId: string;
    managerRevision: number;
  }>();
  const rotateButton = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const [pending, busy] = useState(false);
  const [error, fail] = useState("");
  const account = accounts?.find((a) => a.botId === bot.botId && a.revision === bot.revision);
  const manager = accounts?.find(
    (a) =>
      a.botId === account?.managedBy?.managerBotId &&
      bots.some((b) => b.botId === a.botId && b.revision === a.revision),
  );
  const available = manager?.status === "ready";
  const valid =
    !!dialog &&
    available &&
    dialog.revision === bot.revision &&
    dialog.managerId === manager.botId &&
    dialog.managerRevision === manager.revision;
  useEffect(() => {
    if (dialog && !pending && !reading && !valid) show(undefined);
  }, [dialog, pending, reading, valid]);
  async function apply() {
    if (!dialog || !valid || reading || submitting.current) return;
    submitting.current = true;
    busy(true);
    let submitted = false;
    try {
      const current = await client.getBotManagement();
      const child = current.accounts.find((a) => a.botId === bot.botId);
      const parent = current.accounts.find((a) => a.botId === dialog.managerId);
      if (
        child?.revision !== dialog.revision ||
        child.managedBy?.managerBotId !== dialog.managerId ||
        parent?.revision !== dialog.managerRevision ||
        parent.status !== "ready"
      ) {
        fail("The bot or manager changed. Review the current details before rotating.");
        return;
      }
      submitted = true;
      await client.rotateManagedToken(bot.botId, dialog.revision, dialog.managerRevision);
      fail("");
      report(bot, true);
    } catch (e) {
      if (!submitted) fail("Could not verify the manager. Check its status before trying again.");
      else if (
        e instanceof ManagementError &&
        !["telegram_rotation_uncertain", "internal_error"].includes(e.code)
      )
        fail(e.message);
      else {
        fail("");
        report(bot, false);
      }
    } finally {
      show(undefined);
      await reload();
      submitting.current = false;
      busy(false);
    }
  }
  return (
    <>
      {manager && (
        <Button
          ref={rotateButton}
          className="justify-self-start"
          size="sm"
          variant="outline"
          disabled={reading || pending || !available}
          onClick={() =>
            show({
              revision: bot.revision,
              managerId: manager.botId,
              managerRevision: manager.revision,
            })
          }
        >
          Rotate token
        </Button>
      )}
      {manager && !available && (
        <p className="basis-full text-label text-muted-foreground">
          Restore the manager and wait for it to be ready before rotating.
        </p>
      )}
      <ChangedUser account={account} />
      {error && <Alert tone="warning">{error}</Alert>}
      {accounts && !reading && (!account || (account.managedBy && !manager)) && (
        <LoadFailure retry={reload}>Could not verify the current manager relationship.</LoadFailure>
      )}
      {dialog && (valid || reading || pending) && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !pending) show(undefined);
          }}
        >
          <DialogContent
            className="sm:max-w-md"
            showCloseButton={!pending}
            onCloseAutoFocus={() => rotateButton.current?.focus()}
          >
            <DialogHeader>
              <DialogTitle>Rotate token</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                Telegram will revoke the current token for @{bot.identity.usernames[0]} immediately.
                Other clients using it will lose access. Connections and history stay in place.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={pending} onClick={() => show(undefined)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={pending || reading || !valid} onClick={apply}>
                {pending ? "Rotating…" : "Confirm"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
