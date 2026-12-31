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
        "grid min-h-80 place-content-center justify-items-center gap-2 rounded-xl border p-5 text-center shadow-xs",
        className,
      )}
    >
      {icon}
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {children && (
        <div className="max-w-80 text-sm leading-6 text-muted-foreground">{children}</div>
      )}
      {action}
    </div>
  );
}
