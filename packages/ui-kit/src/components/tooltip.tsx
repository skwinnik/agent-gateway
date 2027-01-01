import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Tooltip as Primitive } from "radix-ui";

type TooltipProps = { content: string } & (
  | { asChild: true; children: ReactElement }
  | { asChild?: false; children: ReactNode }
);

export function Tooltip({ children, content, asChild }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const inspecting = useRef(false);
  function cancelHold() {
    window.clearTimeout(timer.current);
  }
  useEffect(() => cancelHold, []);
  return (
    <Primitive.Provider delayDuration={250}>
      <Primitive.Root open={open} onOpenChange={setOpen}>
        <Primitive.Trigger
          asChild={asChild}
          type="button"
          className={
            asChild
              ? undefined
              : "inline-flex cursor-help rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          }
          onPointerDown={(event) => {
            inspecting.current = false;
            if (!asChild || event.pointerType !== "touch") return;
            cancelHold();
            timer.current = window.setTimeout(() => {
              inspecting.current = true;
              setOpen(true);
            }, 500);
          }}
          onPointerUp={cancelHold}
          onPointerCancel={cancelHold}
          onPointerLeave={cancelHold}
          onContextMenu={(event) => {
            if (inspecting.current) event.preventDefault();
          }}
          onKeyDown={() => {
            inspecting.current = false;
          }}
          onClickCapture={(event) => {
            // Stop the click synthesized on release before the child's handler runs.
            if (!inspecting.current) return;
            inspecting.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={(event) => {
            if (asChild) return;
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
