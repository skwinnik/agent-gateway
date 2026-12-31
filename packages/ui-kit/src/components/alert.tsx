import type { ComponentProps } from "react";
import { cn } from "cn";

const tones = {
  plain: "",
  danger: "text-destructive",
  warning: "rounded-lg bg-amber-50 p-3 text-amber-900",
};

export function Alert({
  tone = "plain",
  className,
  ...props
}: ComponentProps<"div"> & { tone?: keyof typeof tones }) {
  return <div role="alert" className={cn(tones[tone], className)} {...props} />;
}
