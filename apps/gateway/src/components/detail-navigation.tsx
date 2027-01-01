import type { LucideIcon } from "lucide-react";

type DetailLink = { label: string; icon: LucideIcon; href: string; current: boolean };

export function DetailNavigation({ label, links }: { label: string; links: DetailLink[] }) {
  return (
    <nav
      aria-label={label}
      className="flex flex-wrap gap-x-5 border-b font-medium text-muted-foreground"
    >
      {links.map(({ label, icon: Icon, href, current }) => (
        <a
          key={href}
          href={href}
          aria-current={current ? "page" : undefined}
          className="-mb-px flex items-center gap-2 border-b-2 border-transparent py-2 hover:text-foreground aria-[current=page]:border-foreground aria-[current=page]:text-foreground"
        >
          <Icon size={16} />
          {label}
        </a>
      ))}
    </nav>
  );
}
