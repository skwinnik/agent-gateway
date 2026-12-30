import { useState } from "react";
import { DropdownMenu } from "radix-ui";
import { Archive, ArchiveRestore, Ellipsis, Pencil } from "lucide-react";
import { client } from "../client";
import { name } from "../contract";
import type { Metadata, Summary } from "../resources";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "./ui/dialog";

export function ChatMenu({ chat, changed }: { chat: Summary; changed: (id: string) => void }) {
  const [rename, setRename] = useState(false);
  const [title, setTitle] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  if (chat.source !== "web") return null;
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
  const item =
    "flex items-center gap-2 rounded-md p-2 text-sm outline-none cursor-pointer focus:bg-muted [&_svg]:size-4";
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button
            disabled={pending}
            size="icon-sm"
            variant="ghost"
            aria-label="Chat actions"
            title="Chat actions"
          >
            <Ellipsis />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            className="z-50 min-w-36 rounded-lg border bg-white p-1 shadow-md"
          >
            <DropdownMenu.Item
              className={item}
              onSelect={() => {
                setTitle(chat.title ?? "");
                setRename(true);
              }}
            >
              <Pencil />
              Rename
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className={item}
              onSelect={() => void save({ archived: !chat.archivedAt })}
            >
              {chat.archivedAt ? (
                <>
                  <ArchiveRestore />
                  Unarchive
                </>
              ) : (
                <>
                  <Archive />
                  Archive
                </>
              )}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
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
          {error && (
            <p role="alert">Check the current title and archive state before trying again.</p>
          )}
          {rename && (
            <form
              className="grid gap-5"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.safeParse(title).success) void save({ title });
              }}
            >
              <label className="grid gap-2">
                Chat title
                <Input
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
