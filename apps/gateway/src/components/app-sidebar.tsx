import { ArrowUpRight, BookOpen, Layers, Server } from "lucide-react";
import { version } from "../../package.json";
import { Sheet, SheetContent, SheetTitle } from "./ui/sheet";

function Navigation() {
  return (
    <nav className="flex h-full flex-col gap-1 px-3 text-sm font-medium">
      <div className="mb-6 flex h-16 items-center gap-2.5 px-2 text-[17px] font-semibold tracking-tight">
        <span className="grid size-8 place-items-center rounded-[9px] bg-primary text-white shadow-sm">
          <Layers className="size-5" />
        </span>
        Agent Gateway
      </div>
      <a
        href="/"
        aria-current="page"
        className="flex items-center gap-3 rounded-lg bg-secondary px-3 py-2.5 text-secondary-foreground"
      >
        <Server className="size-[17px]" />
        Daemons
      </a>
      <a
        href="/docs"
        target="_blank"
        rel="noreferrer"
        className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-muted-foreground hover:bg-slate-100 hover:text-foreground"
      >
        <BookOpen className="size-[17px]" />
        API reference
        <ArrowUpRight className="ml-auto size-4" />
      </a>
      <div className="mt-auto border-t px-3 py-5 text-xs font-normal text-muted-foreground">
        Gateway <span className="font-mono">v{version}</span>
      </div>
    </nav>
  );
}

export function AppSidebar({
  mobile,
  open,
  close,
}: {
  mobile: boolean;
  open: boolean;
  close: () => void;
}) {
  if (mobile)
    return (
      <Sheet open={open} onOpenChange={close}>
        <SheetContent side="left" className="max-w-64 bg-slate-50 p-0" aria-describedby={undefined}>
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Navigation />
        </SheetContent>
      </Sheet>
    );
  return (
    open && (
      <aside className="sticky top-0 hidden h-svh w-58 shrink-0 border-r bg-slate-50 md:block">
        <Navigation />
      </aside>
    )
  );
}
