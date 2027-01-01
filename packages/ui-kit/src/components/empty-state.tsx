import type { ReactNode } from "react";
import { cn } from "cn";

export function EmptyState({
  title,
  icon,
  children,
  action,
  className,
}: {
  title: string;
  icon?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid min-h-56 min-w-0 place-content-center justify-items-center gap-2 p-4 text-center wrap-anywhere",
        className,
      )}
    >
      {icon}
      <h2 className="text-base font-medium">{title}</h2>
      {children && <div className="max-w-80 text-sm text-muted-foreground">{children}</div>}
      {action}
    </div>
  );
}
