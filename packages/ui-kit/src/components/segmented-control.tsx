import { cn } from "cn";

export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
  stretch,
  variant = "filled",
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  stretch?: boolean;
  variant?: "filled" | "underline";
}) {
  const underline = variant === "underline";
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex flex-wrap text-label",
        underline ? "gap-x-2" : "gap-1 rounded-lg bg-muted p-1",
        className,
      )}
    >
      {options.map((option, index) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onKeyDown={(event) => {
            const next =
              event.key === "ArrowRight"
                ? index + 1
                : event.key === "ArrowLeft"
                  ? index - 1
                  : event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? options.length - 1
                      : undefined;
            if (next === undefined) return;
            event.preventDefault();
            const target = (next + options.length) % options.length;
            event.currentTarget.parentElement?.querySelectorAll("button")[target]?.focus();
            if (options[target] !== value) onChange(options[target]!);
          }}
          onClick={() => {
            if (option !== value) onChange(option);
          }}
          className={cn(
            "px-2 text-muted-foreground first-letter:uppercase hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:font-medium aria-pressed:text-foreground sm:px-3",
            underline
              ? "border-b-2 border-transparent py-2 aria-pressed:border-foreground"
              : "rounded-md py-1 aria-pressed:bg-background aria-pressed:shadow-xs",
            stretch && "flex-1",
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
