import { cn } from "cn";

export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
  stretch,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  stretch?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex gap-1 rounded-lg bg-muted p-1",
        stretch ? "flex-wrap" : "text-[13px]",
        className,
      )}
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          onClick={() => {
            if (option !== value) onChange(option);
          }}
          className={cn(
            "rounded-md px-2 font-medium text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs",
            stretch ? "flex-1 py-1.5" : "py-1 capitalize sm:px-3",
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
