import type { ComponentProps } from "react";
import { cn } from "cn";
import { Search } from "lucide-react";
import { Input } from "./input";

export function SearchInput({
  label,
  className,
  ...props
}: Omit<ComponentProps<typeof Input>, "type" | "aria-label"> & { label: string }) {
  return (
    <label className={cn("relative block min-w-0", className)}>
      <Search
        aria-hidden
        className="absolute pointer-events-none top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input type="search" aria-label={label} className="pl-9" {...props} />
    </label>
  );
}
