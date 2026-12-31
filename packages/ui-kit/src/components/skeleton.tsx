import { cn } from "cn";

export function Skeleton({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      data-slot="skeleton"
      className={cn("block rounded-md bg-slate-200/80 motion-safe:animate-pulse", className)}
    />
  );
}

export function FieldSkeleton({ label }: { label: string }) {
  return (
    <span role="status">
      <span className="sr-only">Loading {label}…</span>
      <Skeleton className="h-9 w-full rounded-lg" />
    </span>
  );
}
