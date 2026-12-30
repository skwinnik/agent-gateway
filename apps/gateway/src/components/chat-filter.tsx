import { Check, ChevronDown } from "lucide-react";
import { Select } from "radix-ui";
import { Button } from "./ui/button";

type Option<T> = { value: T; label: string; detail?: string };

export function ChatFilter<T extends string>({
  label,
  all,
  value,
  options,
  onChange,
}: {
  label: string;
  all?: string;
  value?: T;
  options: Option<T>[];
  onChange: (value?: T) => void;
}) {
  const selected = options.find((option) => option.value === value);
  const items: Option<string>[] = all ? [{ value: "all", label: all }, ...options] : options;
  return (
    <Select.Root
      value={value ?? "all"}
      onValueChange={(next) => onChange(options.find((option) => option.value === next)?.value)}
    >
      <Select.Trigger asChild aria-label={label}>
        <Button
          variant="outline"
          size="lg"
          className="min-w-0 justify-between border-input font-normal"
          title={selected?.detail ? `${selected.label} · ${selected.detail}` : selected?.label}
        >
          <span className="truncate">
            <Select.Value>{selected?.label ?? all}</Select.Value>
          </span>
          <Select.Icon asChild>
            <ChevronDown className="text-muted-foreground" />
          </Select.Icon>
        </Button>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 max-h-[min(20rem,var(--radix-select-content-available-height))] max-w-[min(22rem,calc(100vw-1rem))] min-w-(--radix-select-trigger-width) overflow-hidden rounded-lg border bg-popover shadow-md"
        >
          <Select.Viewport className="p-1">
            {items.map((item) => (
              <Select.Item
                key={item.value}
                value={item.value}
                textValue={item.label}
                className="relative flex cursor-pointer items-center rounded-md py-2 pr-8 pl-2 text-sm wrap-anywhere outline-none select-none data-highlighted:bg-muted data-[state=checked]:text-primary"
              >
                <Select.ItemText>
                  {item.label}
                  {item.detail && (
                    <code className="text-xs text-muted-foreground"> · {item.detail}</code>
                  )}
                </Select.ItemText>
                <Select.ItemIndicator className="absolute right-2">
                  <Check className="size-4" />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
