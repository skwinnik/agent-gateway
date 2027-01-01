import type { ComponentProps } from "react";
import { cn } from "cn";

type ChoiceProps = Omit<ComponentProps<"input">, "type">;

function Choice({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "size-4 shrink-0 align-middle accent-primary disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive/50 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    />
  );
}

export function Checkbox(props: ChoiceProps) {
  return <Choice {...props} type="checkbox" />;
}

export function Radio(props: ChoiceProps) {
  return <Choice {...props} type="radio" />;
}
