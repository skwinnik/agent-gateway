import { useEffect, useState, type RefObject } from "react";
import {
  Plug,
  KeyRound,
  Send,
  UsersRound,
  ArrowUpRight,
  BookOpen,
  Layers,
  Server,
  Bot,
  MessagesSquare,
  ChevronRight,
} from "lucide-react";
import { cn } from "cn";
import { links, useNavigation } from "../navigation";
import { version } from "../../package.json";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
} from "@agent-gateway/ui-kit";

const icons = {
  mcp: Plug,
  daemons: Server,
  agents: Bot,
  providers: KeyRound,
  chats: MessagesSquare,
  telegram: Send,
  "telegram-directory": UsersRound,
};
type NavigationProps = { rail: boolean; close: () => void; home: () => void };
function Navigation({ rail, close, home }: NavigationProps) {
  const { page } = useNavigation();
  const [telegram, setTelegram] = useState(true);
  useEffect(() => {
    if (page === "telegram-directory" && !rail) setTelegram(true);
  }, [page, rail]);
  const item = cn(
    "flex min-h-8 items-center gap-2.5 rounded-md px-2 text-sm hover:bg-muted focus-visible:ring-2 aria-[current=page]:font-medium",
    rail
      ? "aria-[current=page]:bg-secondary aria-[current=page]:text-secondary-foreground"
      : "aria-[current=page]:bg-slate-100",
  );
  function link(key: keyof typeof links, iconOnly = rail) {
    const { label, href } = links[key];
    const Icon = icons[key];
    return (
      <a
        href={href}
        className={cn(
          item,
          key === "telegram" && !iconOnly && "pr-9",
          iconOnly && "mx-auto size-9 justify-center",
        )}
        title={iconOnly ? label : undefined}
        onClick={key === "daemons" ? home : close}
        aria-current={page === key ? "page" : undefined}
      >
        <Icon size={16} />
        <span className={iconOnly ? "sr-only" : undefined}>{label}</span>
      </a>
    );
  }
  return (
    <nav aria-label="Dashboard" className="flex h-full flex-col gap-1 overflow-y-auto p-2">
      <a
        href="#/"
        onClick={home}
        aria-label="Agent Gateway"
        className={cn(
          "mb-4 flex h-9 shrink-0 items-center gap-2 px-1 text-[15px] font-semibold tracking-tight",
          rail && "justify-center",
        )}
      >
        <span className="grid size-7 place-items-center rounded-lg bg-primary text-white">
          <Layers size={17} />
        </span>
        {!rail && (
          <span className="leading-tight">
            Agent Gateway
            <span className="block text-xs font-normal text-muted-foreground">v{version}</span>
          </span>
        )}
      </a>
      <div className="grid gap-1">
        {link("daemons")}
        {link("providers")}
        {link("agents")}
        {link("chats")}
      </div>
      {rail ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Telegram"
              title="Telegram"
              aria-current={page.startsWith("telegram") ? "true" : undefined}
              className={cn(
                "mx-auto rounded-md aria-expanded:bg-secondary aria-expanded:text-primary",
                page.startsWith("telegram") && "bg-secondary text-primary",
              )}
            >
              <Send />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" sideOffset={10} aria-label="Telegram">
            <DropdownMenuItem asChild>{link("telegram", false)}</DropdownMenuItem>
            <div className="ml-4 border-l pl-2">
              <DropdownMenuItem asChild onSelect={() => setTelegram(true)}>
                {link("telegram-directory", false)}
              </DropdownMenuItem>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <div className="mt-4 grid gap-1">
          <h2 className="px-2 py-1 text-xs font-medium text-muted-foreground">Gateways</h2>
          <div className="relative">
            {link("telegram")}
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-0 right-0 aria-expanded:bg-transparent aria-expanded:hover:bg-slate-200/60"
              aria-label="Toggle Telegram submenu"
              aria-expanded={telegram}
              onClick={() => setTelegram(!telegram)}
            >
              <ChevronRight className={telegram ? "rotate-90" : undefined} />
            </Button>
          </div>
          {telegram && <div className="ml-4 border-l pl-2">{link("telegram-directory")}</div>}
        </div>
      )}
      {!rail && (
        <h2 className="mt-4 px-2 py-1 text-xs font-medium text-muted-foreground">Integrations</h2>
      )}
      {link("mcp")}
      <div className="mt-auto pt-6">
        <a
          href="/docs"
          target="_blank"
          rel="noreferrer"
          onClick={close}
          className={cn(item, "text-muted-foreground", rail && "mx-auto size-9 justify-center")}
          title={rail ? "API reference" : undefined}
        >
          <BookOpen size={16} />
          <span className={rail ? "sr-only" : undefined}>API reference</span>
          {!rail && <ArrowUpRight className="ml-auto size-4" />}
        </a>
      </div>
    </nav>
  );
}

export function AppSidebar({
  mobile,
  open,
  toggleRef,
  ...props
}: NavigationProps & {
  mobile: boolean;
  open: boolean;
  toggleRef: RefObject<HTMLButtonElement | null>;
}) {
  if (mobile)
    return (
      <Sheet open={open} onOpenChange={props.close}>
        <SheetContent
          side="left"
          className="max-w-64 p-0"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            toggleRef.current?.focus();
          }}
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <Navigation {...props} rail={false} />
        </SheetContent>
      </Sheet>
    );
  return (
    <aside
      className={cn(
        "sticky top-0 h-dvh shrink-0 border-r",
        props.rail ? "w-14 bg-slate-50" : "w-55 bg-background",
      )}
    >
      <Navigation {...props} />
    </aside>
  );
}
