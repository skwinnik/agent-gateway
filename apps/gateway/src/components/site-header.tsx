import { PanelLeft } from "lucide-react";
import { Button } from "./ui/button";
import { Separator } from "./ui/separator";

export function SiteHeader({ toggle, live }: { toggle: () => void; live: boolean | undefined }) {
  return (
    <header className="flex h-16 items-center gap-3 border-b px-4 text-sm sm:px-7">
      <Button
        size="icon"
        className="-ml-2"
        variant="ghost"
        aria-label="Toggle sidebar"
        onClick={toggle}
      >
        <PanelLeft className="size-[18px]" />
      </Button>
      <Separator orientation="vertical" className="h-4 w-px" />
      <span className="font-medium md:hidden">Agent Gateway</span>
      <span className="hidden font-medium md:inline">Management</span>
      <span
        role="status"
        className="ml-auto flex items-center gap-2 text-xs text-muted-foreground sm:text-sm"
      >
        <span
          className={`size-2 rounded-full ${live ? "bg-emerald-500 ring-3 ring-emerald-50" : "bg-amber-500"}`}
        />
        {live === undefined ? "Connecting" : live ? "Live updates" : "Reconnecting"}
      </span>
    </header>
  );
}
