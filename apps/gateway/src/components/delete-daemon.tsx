import { useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { client, DaemonNotFound } from "../client";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";

type Props = {
  daemonId: string;
  name: string;
  live: boolean;
  refresh: () => void;
};

export function DeleteDaemon({ daemonId, name, live, refresh }: Props) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"idle" | "deleting" | "failed">("idle");
  const submitted = useRef(false);
  const deleting = state === "deleting";

  async function confirm() {
    if (submitted.current) return;
    submitted.current = true;
    setState("deleting");
    try {
      await client.delete(daemonId);
      setOpen(false);
      if (!live) refresh();
    } catch (error) {
      if (error instanceof DaemonNotFound) setOpen(false);
      else setState("failed");
      refresh();
    } finally {
      submitted.current = false;
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (submitted.current) return;
        setState("idle");
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          title="Delete daemon"
          aria-label="Delete daemon"
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 />
        </Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={!deleting}
        className="max-h-[92svh] overflow-y-auto p-6 sm:max-w-md"
      >
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">Delete daemon?</DialogTitle>
          <DialogDescription className="leading-6">
            The daemon will lose access to this gateway and any active connection will close. The
            service and saved configuration will remain on the host. Agents on this daemon will
            become unavailable and their chats will become permanently read-only. This cannot be
            undone.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1 rounded-lg border bg-muted/50 p-3">
          <span className="font-medium wrap-anywhere">{name}</span>
          <code className="text-xs break-all text-muted-foreground">{daemonId}</code>
        </div>
        {state === "failed" && (
          <p role="alert" className="text-destructive">
            Could not confirm deletion. Check the daemon list before trying again.
          </p>
        )}
        <DialogFooter className="-mx-6 -mb-6 px-6">
          <DialogClose asChild>
            <Button variant="outline" size="lg" disabled={deleting}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            size="lg"
            variant="destructive"
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={confirm}
            disabled={deleting}
          >
            {deleting ? "Deleting…" : "Delete daemon"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
