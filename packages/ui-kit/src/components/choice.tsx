import type { ComponentProps } from "react";
import { cn } from "cn";

type ChoiceProps = Omit<ComponentProps<"input">, "type">;

function Choice({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "shrink-0 accent-primary focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed",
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
