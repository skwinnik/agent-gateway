import { Switch as Primitive } from "radix-ui";

type SwitchProps = {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
};

export function Switch({ label, ...props }: SwitchProps) {
  return (
    <Primitive.Root
      aria-label={label}
      className="inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-muted-foreground p-0.5 transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary"
      {...props}
    >
      <Primitive.Thumb className="size-4 rounded-full bg-background shadow-sm transition-transform data-[state=checked]:translate-x-4" />
    </Primitive.Root>
  );
}
