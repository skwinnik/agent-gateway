import {
  Send,
  UsersRound,
  ArrowUpRight,
  BookOpen,
  Layers,
  Server,
  Bot,
  MessagesSquare,
} from "lucide-react";
import { useNavigation } from "../navigation";
import { version } from "../../package.json";
import { Sheet, SheetContent, SheetTitle } from "@agent-gateway/ui-kit";

function Navigation({ close }: { close: () => void }) {
  const { page } = useNavigation();
  return (
    <nav className="flex h-full flex-col gap-1 px-3 text-sm font-medium">
      <div className="mb-6 flex h-16 items-center gap-2.5 px-2 text-[17px] font-semibold tracking-tight">
        <span className="grid size-8 place-items-center rounded-[9px] bg-primary text-white shadow-sm">
          <Layers className="size-5" />
        </span>
        Agent Gateway
      </div>
      {(
        [
          ["Daemons", "/", Server],
          ["Agents", "#/agents", Bot],
          ["Chats", "#/chats", MessagesSquare],
        ] as const
      ).map(([label, href, Icon]) => (
        <a
          key={href}
          href={href}
          onClick={close}
          aria-current={page === label.toLowerCase() ? "page" : undefined}
          className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-muted-foreground hover:bg-slate-100 hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-secondary-foreground"
        >
          <Icon className="size-[17px]" />
          {label}
        </a>
      ))}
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
      <h2 className="mt-5 px-3 py-1 text-xs font-semibold text-muted-foreground">Gateways</h2>
      <a
        href="#/gateways/telegram"
        aria-current={page === "telegram" ? "page" : undefined}
        onClick={close}
        className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-muted-foreground hover:bg-slate-100 hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-secondary-foreground"
      >
        <Send className="size-[17px]" />
        Telegram
      </a>
      <div className="ml-5 border-l pl-2">
        <a
          href="#/gateways/telegram/users-groups"
          aria-current={page === "telegram-directory" ? "page" : undefined}
          onClick={close}
          className="flex items-center gap-2 rounded-lg px-2 py-2 text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:bg-secondary aria-[current=page]:text-secondary-foreground"
        >
          <UsersRound size={16} /> Users &amp; Groups
        </a>
      </div>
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
          <Navigation close={close} />
        </SheetContent>
      </Sheet>
    );
  return (
    open && (
      <aside className="sticky top-0 hidden h-svh w-58 shrink-0 border-r bg-slate-50 md:block">
        <Navigation close={close} />
      </aside>
    )
  );
}
