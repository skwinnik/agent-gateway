import { Check, ChevronDown } from "lucide-react";
import { Select as SelectPrimitive } from "radix-ui";
import { Button } from "./button";

export type SelectOption<T extends string> = {
  value: T;
  label: string;
  detail?: string;
  disabled?: boolean;
};

export function Select<T extends string>({
  label,
  placeholder,
  showTitle = true,
  invalid,
  describedBy,
  disabled,
  value,
  options,
  onChange,
}: {
  label: string;
  placeholder?: string;
  showTitle?: boolean;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
  value?: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <SelectPrimitive.Root
      value={selected?.value ?? ""}
      disabled={disabled || !options.length}
      onValueChange={(next) => {
        const option = options.find((item) => item.value === next);
        if (option && !option.disabled) onChange(option.value);
      }}
    >
      <SelectPrimitive.Trigger asChild aria-label={label}>
        <Button
          variant="outline"
          aria-invalid={invalid}
          aria-describedby={describedBy}
          className="w-full min-w-0 justify-between border-input font-normal disabled:bg-muted"
          title={
            !showTitle
              ? undefined
              : selected?.detail
                ? `${selected.label}\n${selected.detail}`
                : selected?.label
          }
        >
          <span className="truncate">
            <SelectPrimitive.Value placeholder={placeholder}>
              {selected?.label}
            </SelectPrimitive.Value>
          </span>
          <SelectPrimitive.Icon asChild>
            <ChevronDown className="text-muted-foreground" />
          </SelectPrimitive.Icon>
        </Button>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 max-h-[min(20rem,var(--radix-select-content-available-height))] w-(--radix-select-trigger-width) max-w-[calc(100vw-1rem)] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md"
        >
          <SelectPrimitive.Viewport className="p-1">
            {options.map((item) => (
              <SelectPrimitive.Item
                key={item.value}
                value={item.value}
                disabled={item.disabled}
                textValue={item.label}
                className="relative flex cursor-pointer items-center rounded-sm py-1.5 pr-8 pl-2 text-sm wrap-anywhere outline-none select-none data-disabled:cursor-not-allowed data-disabled:opacity-50 data-highlighted:bg-secondary data-[state=checked]:text-primary"
              >
                <SelectPrimitive.ItemText>
                  {item.label}
                  {item.detail && (
                    <code className="mt-0.5 block text-xs whitespace-pre-line text-muted-foreground">
                      {item.detail}
                    </code>
                  )}
                </SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="absolute right-2">
                  <Check className="size-4" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
