import type { ComponentProps } from "react";
import { cn } from "cn";

const tones = {
  plain: "",
  danger: "text-destructive",
  warning: "rounded-md bg-amber-50 px-3 py-2 text-amber-900",
};

export function Alert({
  tone = "plain",
  className,
  ...props
}: ComponentProps<"div"> & { tone?: keyof typeof tones }) {
  return (
    <div
      role="alert"
      className={cn("min-w-0 text-sm wrap-anywhere", tones[tone], className)}
      {...props}
    />
  );
}
