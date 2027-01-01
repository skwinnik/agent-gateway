import { useState, type ReactNode } from "react";
import { Tooltip as Primitive } from "radix-ui";

/** A focusable hint for non-interactive content such as a status badge. */
export function Tooltip({ children, content }: { children: ReactNode; content: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Primitive.Provider delayDuration={250}>
      <Primitive.Root open={open} onOpenChange={setOpen}>
        <Primitive.Trigger
          type="button"
          className="inline-flex cursor-help rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={(event) => {
            // Keep the hint visible after a tap on devices without hover.
            event.preventDefault();
            setOpen(true);
          }}
        >
          {children}
        </Primitive.Trigger>
        <Primitive.Portal>
          <Primitive.Content
            sideOffset={6}
            collisionPadding={12}
            className="z-50 max-w-[min(20rem,calc(100vw-1.5rem))] max-h-(--radix-tooltip-content-available-height) overflow-y-auto rounded-md bg-foreground px-2.5 py-1.5 text-xs leading-5 wrap-anywhere text-background shadow-md"
          >
            {content}
            <Primitive.Arrow className="fill-foreground" />
          </Primitive.Content>
        </Primitive.Portal>
      </Primitive.Root>
    </Primitive.Provider>
  );
}
