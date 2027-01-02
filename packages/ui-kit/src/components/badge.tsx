import type { ComponentProps } from "react";
import { cn } from "cn";

const tones = {
  neutral: "bg-slate-100 text-slate-600 ring-slate-200 before:bg-slate-400",
  info: "bg-blue-50 text-blue-800 ring-blue-200 before:bg-blue-500",
  success: "bg-emerald-50 text-emerald-800 ring-emerald-200/70 before:bg-emerald-500",
  warning: "bg-amber-50 text-amber-800 ring-amber-200/70 before:bg-amber-500",
  danger: "bg-red-50 text-red-800 ring-red-200 before:bg-red-500",
};

export function Badge({
  variant = "pill",
  tone = "neutral",
  className,
  ...props
}: ComponentProps<"span"> & { tone?: keyof typeof tones; variant?: "pill" | "dot" | "inline" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-medium before:size-1.5 before:shrink-0 before:rounded-full",
        tones[tone],
        variant === "pill"
          ? "rounded-full px-2 py-0.5 text-xs ring-1 ring-inset"
          : "min-w-0 max-w-full bg-transparent text-label wrap-anywhere",
        variant === "dot" && "badge-frame",
        className,
      )}
      {...props}
    />
  );
}
