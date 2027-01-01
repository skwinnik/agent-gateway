import { useState } from "react";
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

export function ManagedCredentials({
  bot,
  accounts,
  accountHref,
  reload,
}: {
  bot: BotAccount;
  accounts: BotManagement[];
  accountHref?: string;
  reload: () => Promise<void>;
}) {
  const [dialog, show] = useState<{ rotate: boolean; revision: number; managerRevision: number }>();
  const [pending, busy] = useState(false),
    [error, fail] = useState("");
  const account = accounts.find((a) => a.botId === bot.botId);
  const manager = accounts.find((a) => a.botId === account?.managedBy?.managerBotId);
  if (!account?.managedBy && !account?.recoveryRequired) return null;
  const available = manager?.status === "ready" && account.revision === bot.revision;
  function open(rotate: boolean) {
    if (!manager) return;
    fail("");
    show({ rotate, revision: bot.revision, managerRevision: manager.revision });
  }
  async function apply() {
    if (!dialog || pending || error || !available) return;
    busy(true);
    try {
      const write = dialog.rotate ? client.rotateManagedToken : client.recoverManagedToken;
      await write(bot.botId, dialog.revision, dialog.managerRevision);
      show(undefined);
    } catch (e) {
      fail(
        e instanceof ManagementError
          ? e.message
          : "Could not confirm the result. Check the account and recover the current token.",
      );
    } finally {
      await reload();
      busy(false);
    }
  }
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <ChangedUser account={account} />
      {account.recoveryRequired && (
        <Alert tone="warning">
          Rotation uncertain. Recover the current token before rotating again.
        </Alert>
      )}
      {!available && (
        <p className="text-muted-foreground">
          Manager unavailable.{" "}
          {accountHref ? (
            <a className="text-primary underline" href={accountHref}>
              Replace the token on the bot account
            </a>
          ) : (
            "Use Replace token to enter a token from BotFather."
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!available || account.recoveryRequired}
          onClick={() => open(true)}
        >
          Rotate token
        </Button>
        <Button size="sm" variant="outline" disabled={!available} onClick={() => open(false)}>
          Recover token
        </Button>
      </div>
      {dialog && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !pending) show(undefined);
          }}
        >
          <DialogContent className="grid-cols-1 p-6 sm:max-w-md" showCloseButton={!pending}>
            <DialogHeader>
              <DialogTitle>{dialog.rotate ? "Rotate token" : "Recover token"}</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                @{bot.identity.usernames[0]} ·{" "}
                {dialog.rotate
                  ? "Telegram will revoke the current token immediately. Other clients using it will stop working."
                  : "Fetch the current token through the manager without revoking it."}{" "}
                Connections and history stay in place.
              </DialogDescription>
            </DialogHeader>
            {error && <Alert tone="danger">{error}</Alert>}
            <DialogFooter>
              <Button variant="outline" disabled={pending} onClick={() => show(undefined)}>
                {error ? "Done" : "Cancel"}
              </Button>
              <Button
                variant={dialog.rotate ? "destructive" : "default"}
                disabled={
                  pending ||
                  !!error ||
                  !available ||
                  dialog.managerRevision !== manager?.revision ||
                  dialog.revision !== bot.revision ||
                  (dialog.rotate && account.recoveryRequired)
                }
                onClick={apply}
              >
                Confirm
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
