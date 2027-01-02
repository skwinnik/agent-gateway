import { useState, type Ref } from "react";
import { Archive, ArchiveRestore, Bug, Ellipsis, Pencil } from "lucide-react";
import { client } from "../client";
import { name } from "../contract";
import type { Metadata, Summary } from "../resources";
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
} from "@agent-gateway/ui-kit";

export function ChatMenu({
  chat,
  changed,
  debug,
  ref,
}: {
  chat: Summary;
  changed: (id: string) => void;
  debug?: { open: boolean; toggle: () => void };
  ref?: Ref<HTMLButtonElement>;
}) {
  const [rename, setRename] = useState(false);
  const [title, setTitle] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const web = chat.source === "web";
  if (!web && !(chat.source === "telegram" && debug)) return null;
  async function save(edit: Metadata) {
    if (pending) return;
    setPending(true);
    setError(false);
    try {
      await client.updateConversation(chat.conversationId, edit);
      setRename(false);
    } catch {
      setError(true);
    } finally {
      setPending(false);
      changed(chat.conversationId);
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={ref}
            disabled={pending}
            size="icon-sm"
            variant="ghost"
            aria-label="Chat actions"
            title="Chat actions"
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {web && (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  setTitle(chat.title ?? "");
                  setRename(true);
                }}
              >
                <Pencil />
                Rename
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void save({ archived: !chat.archivedAt })}>
                {chat.archivedAt ? <ArchiveRestore /> : <Archive />}
                {chat.archivedAt ? "Unarchive" : "Archive"}
              </DropdownMenuItem>
            </>
          )}
          {debug && (
            <DropdownMenuItem
              aria-controls={debug.open ? "runtime-debug" : undefined}
              onSelect={debug.toggle}
            >
              <Bug />
              {debug.open ? "Close Debug" : "Debug"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={rename || error}
        onOpenChange={(open) => {
          if (!pending && !open) {
            setRename(false);
            setError(false);
          }
        }}
      >
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>{rename ? "Rename chat" : "Could not confirm the change"}</DialogTitle>
          {error && <Alert>Check the current title and archive state before trying again.</Alert>}
          {rename && (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.safeParse(title).success) void save({ title });
              }}
            >
              <label className="grid gap-2">
                Chat title
                <Input
                  aria-invalid={!name.safeParse(title).success}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={128}
                  required
                />
              </label>
              <DialogFooter>
                <Button
                  type="button"
                  disabled={pending}
                  variant="outline"
                  onClick={() => {
                    setRename(false);
                    setError(false);
                  }}
                >
                  Cancel
                </Button>
                <Button disabled={pending || !name.safeParse(title).success} type="submit">
                  Save title
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
