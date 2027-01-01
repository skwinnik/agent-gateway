import type { LucideIcon } from "lucide-react";

type DetailLink = { label: string; icon: LucideIcon; href: string; current: boolean };

export function DetailNavigation({ label, links }: { label: string; links: DetailLink[] }) {
  return (
    <nav aria-label={label} className="flex gap-6 border-b font-medium text-muted-foreground">
      {links.map(({ label, icon: Icon, href, current }) => (
        <a
          key={href}
          href={href}
          aria-current={current ? "page" : undefined}
          className="-mb-px flex items-center gap-2 border-b-2 border-transparent py-3 hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-primary"
        >
          <Icon size={16} />
          {label}
        </a>
      ))}
    </nav>
  );
}
