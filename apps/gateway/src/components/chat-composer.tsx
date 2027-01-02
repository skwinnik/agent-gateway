import { useEffect, useRef, useState } from "react";
import { ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react";
import { ListPlus, X } from "lucide-react";
import type { QueuedMessage } from "../resources";
import { Button } from "@agent-gateway/ui-kit";

export function MessageInput({
  afterDemo,
  enqueue,
}: {
  afterDemo: boolean;
  enqueue?: (text: string) => Promise<boolean>;
}) {
  const aui = useAui();
  const input = useRef<HTMLTextAreaElement>(null);
  const disabled = useAuiState((s) => s.thread.isDisabled);
  const empty = useAuiState((s) => !s.composer.text.trim());
  const running = useAuiState((s) => s.thread.isRunning);
  const [unconfirmed, setUnconfirmed] = useState<string[]>([]);
  async function add() {
    const text = aui.composer.getState().text;
    if (!enqueue || disabled || !text.trim()) return;
    aui.composer.setText("");
    input.current?.focus({ preventScroll: true });
    if (!(await enqueue(text)) && input.current) {
      if (aui.composer.getState().text) setUnconfirmed((items) => [...items, text]);
      else aui.composer.setText(text);
    }
  }
  useEffect(() => {
    const field = input.current;
    if (!field || disabled) return;

    const focusMessage = () => {
      const active = document.activeElement;
      if (active !== document.body && !active?.matches('a[aria-current="page"]')) return;
      if (!field.closest('[aria-hidden="true"], [inert]')) field.focus({ preventScroll: true });
    };
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.key.length !== 1 ||
        event.key === " "
      )
        return;
      focusMessage();
    }

    focusMessage();
    window.addEventListener("focus", focusMessage);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("focus", focusMessage);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [disabled, running]);
  return (
    <>
      {unconfirmed.length > 0 && (
        <div className="max-h-24 w-full overflow-auto text-sm">
          <div className="flex items-center justify-between">
            Unconfirmed messages
            <Button type="button" variant="ghost" size="xs" onClick={() => setUnconfirmed([])}>
              Dismiss
            </Button>
          </div>
          {unconfirmed.map((text, index) => (
            <p key={index} className="wrap-anywhere whitespace-pre-wrap">
              {text}
            </p>
          ))}
        </div>
      )}
      <ComposerPrimitive.Input
        ref={input}
        aria-label="Message"
        placeholder={
          enqueue ? "Queue a message…" : afterDemo ? "Message the live agent…" : "Write a message…"
        }
        submitMode="enter"
        onKeyDown={(event) => {
          if (
            enqueue &&
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing &&
            event.keyCode !== 229
          ) {
            event.preventDefault();
            void add();
          }
        }}
        maxLength={16384}
        rows={1}
        className="max-h-[min(10rem,24dvh)] min-h-9 min-w-0 flex-1 resize-none px-2 py-2 text-sm outline-none"
      />
      {enqueue && (
        <Button
          type="button"
          aria-label="Queue message"
          title="Queue message (Enter)"
          disabled={disabled || empty}
          variant="outline"
          size="icon"

          onClick={() => void add()}
        >
          <ListPlus />
        </Button>
      )}
    </>
  );
}

export function MessageQueue({
  items,
  resume,
  remove,
  disabled,
  available,
}: {
  items: (QueuedMessage & { sender?: string })[];
  resume?: () => void;
  remove: (requestId: string) => void;
  disabled: boolean;
  available: boolean;
}) {
  return (
    <section aria-label="Message queue" className="mb-2 rounded-md border bg-muted/50 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
        <span aria-live="polite" className="inline-flex items-center gap-2">
          {resume ? "Queue paused" : "Queued"}{" "}
          <span className="rounded bg-muted px-1 tabular-nums">{items.length}</span>
        </span>
        {resume && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={disabled || !available}
            onClick={resume}
          >
            Resume queue
          </Button>
        )}
      </div>
      <ol className="mt-1 max-h-[20dvh] overflow-y-auto">
        {items.map(({ requestId, text, sender }, index) => (
          <li className="flex items-start gap-2 py-0.5 text-label" key={requestId}>
            <span className="text-xs text-muted-foreground">{index + 1}.</span>
            <span className="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap" title={text}>
              {sender && <strong className="block">{sender}</strong>}
              {text}
            </span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={`Remove queued message ${index + 1}`}
              disabled={disabled}
              onClick={() => remove(requestId)}
            >
              <X />
            </Button>
          </li>
        ))}
      </ol>
    </section>
  );
}
