import type { ReactNode } from "react";
import { Pencil, TriangleAlert, type LucideIcon } from "lucide-react";
import { Button, Tooltip } from "@agent-gateway/ui-kit";

type Field = {
  label: string;
  icon: LucideIcon;
  value: ReactNode;
  warning?: string;
};

export function DetailBasics({
  fields,
  onEdit,
  disabled,
}: {
  fields: Field[];
  onEdit: () => void;
  disabled?: boolean;
}) {
  return (
    <section aria-label="Basics" className="min-w-0 rounded-lg border">
      <div className="flex items-center justify-between rounded-t-lg border-b bg-muted/50 px-3 py-2.5 @md:px-4">
        <h2 className="font-semibold">Basics</h2>
        <Button size="sm" variant="outline" disabled={disabled} onClick={onEdit}>
          <Pencil />
          Edit
        </Button>
      </div>
      <dl className="divide-y px-3 @md:px-4">
        {fields.map(({ label, icon: Icon, value, warning }) => (
          <div
            key={label}
            className="grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 py-2.5 @max-md:last:grid-cols-1 @md:grid-cols-[10rem_minmax(0,1fr)] @md:gap-x-6"
          >
            <dt className="flex items-center gap-2 text-label text-muted-foreground">
              <Icon size={15} aria-hidden />
              {label}
            </dt>
            <dd className="flex min-w-0 items-start gap-1 wrap-anywhere">
              {value}
              {warning && (
                <Tooltip content={warning}>
                  <span className="-my-0.5 grid size-6 place-items-center text-amber-700">
                    <TriangleAlert size={16} aria-hidden />
                    <span className="sr-only">{label} warning</span>
                  </span>
                </Tooltip>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
