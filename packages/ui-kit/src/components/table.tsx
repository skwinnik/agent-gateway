import * as React from "react";
import { cn } from "cn";

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div data-slot="table-container" className="@container relative w-full overflow-x-auto">
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return <thead data-slot="table-header" className={className} {...props} />;
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={className} {...props} />;
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn("border-t bg-muted/50 font-medium", className)}
      {...props}
    />
  );
}

const independentTarget =
  'a, button, input, select, textarea, label, summary, [tabindex], [contenteditable], [aria-disabled], [role="button"], [role="link"], [role="switch"], [role="checkbox"]';

function TableRow({
  primaryAction,
  className,
  onClick,
  ...props
}: React.ComponentProps<"tr"> & { primaryAction?: boolean }) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        // Disabled buttons must still intercept hits above a clickable row.
        primaryAction &&
          "cursor-pointer has-[:focus-visible]:bg-muted/50 [&_button:disabled]:pointer-events-auto [&_button:disabled]:cursor-not-allowed",
        className,
      )}
      onClick={
        primaryAction
          ? (event) => {
              onClick?.(event);
              const { target, currentTarget: row } = event;
              if (
                event.defaultPrevented ||
                event.button !== 0 ||
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                event.shiftKey ||
                !(target instanceof Element) ||
                !row.contains(target) ||
                target.closest(independentTarget) ||
                row.ownerDocument.getSelection()?.isCollapsed === false
              )
                return;
              row
                .querySelector<HTMLElement>("a[data-row-primary], button[data-row-primary]")
                ?.click();
            }
          : onClick
      }
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "h-9 px-2 text-left align-middle text-xs font-medium wrap-anywhere text-muted-foreground @2xl:px-4 [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "h-10 px-2 py-1 align-middle wrap-anywhere @2xl:px-4 [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

function TableCaption({ className, ...props }: React.ComponentProps<"caption">) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-2 text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };
