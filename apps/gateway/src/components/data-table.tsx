import { useState } from "react";
import { AddDaemon } from "./add-daemon";
import { LoadFailure } from "./loading";
import { useIsMobile } from "../hooks/use-mobile";
import { Server } from "lucide-react";
import type { Daemon } from "../contract";
import { DeleteDaemon } from "./delete-daemon";
import { DaemonStatus } from "./daemon-status";
import {
  Button,
  EmptyState,
  SearchInput,
  SegmentedControl,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@agent-gateway/ui-kit";

export function DataTable({
  daemons,
  open,
  live,
  refresh,
}: {
  daemons?: Daemon[];
  open: (id: string) => void;
  live?: boolean;
  refresh: () => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const mobile = useIsMobile();
  const loading = !daemons && live === undefined;
  const matches = daemons?.filter(
    ({ name, daemonId, state }) =>
      (status === "all" || status === state) &&
      (name + " " + daemonId).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section className="@container">
      {live === false && (
        <LoadFailure retry={refresh}>
          {daemons
            ? "Live updates interrupted. These records may be stale."
            : "Could not load daemons. Reconnecting…"}
        </LoadFailure>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2 sm:px-5">
        {loading && <Skeleton className="h-9.5 w-64 max-w-full" />}
        {!!daemons?.length && (
          <SegmentedControl
            variant="underline"
            label="Daemon status"
            options={["all", "online", "pending", "offline"]}
            value={status}
            onChange={setStatus}
          />
        )}
        <div className="flex flex-1 flex-wrap items-center justify-end gap-2 @max-2xl:basis-full">
          {loading && <Skeleton className="h-9 min-w-32 flex-1 @2xl:max-w-56" />}
          {!!daemons?.length && (
            <SearchInput
              className="min-w-32 flex-1 @2xl:max-w-56"
              label="Search daemons"
              placeholder={mobile ? "Name or ID" : "Search by name or ID"}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
          <AddDaemon
            daemons={daemons ?? []}
            live={!!live}
            refresh={refresh}
            onCreated={() => {
              setStatus("all");
              setQuery("");
            }}
          />
        </div>
      </div>
      {daemons?.length === 0 ? (
        <EmptyState title="No daemons yet" icon={<Server className="size-6 text-primary" />}>
          Add your first daemon to connect a macOS or Linux host to this gateway.
        </EmptyState>
      ) : (
        (daemons || loading) && (
          <div role={loading ? "status" : undefined}>
            {loading && <span className="sr-only">Loading daemons…</span>}
            <Table aria-label="Daemons" className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="@2xl:w-[35%]">Daemon</TableHead>
                  <TableHead className="w-24 @2xl:w-30">Status</TableHead>
                  <TableHead className="hidden @2xl:table-cell">OS</TableHead>
                  <TableHead className="hidden @2xl:table-cell">Version</TableHead>
                  <TableHead className="w-12 @2xl:w-16">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading &&
                  [0, 1, 2, 3].map((row) => (
                    <TableRow key={row} aria-hidden="true">
                      <TableCell>
                        <Skeleton className={row % 2 ? "h-3.5 w-1/3" : "h-3.5 w-1/2"} />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="h-3.5 w-16" />
                      </TableCell>
                      <TableCell className="hidden @2xl:table-cell">
                        <Skeleton className="h-3.5 w-2/3" />
                      </TableCell>
                      <TableCell className="hidden @2xl:table-cell">
                        <Skeleton className="h-3.5 w-2/3" />
                      </TableCell>
                      <TableCell>
                        <Skeleton className="ml-auto size-8" />
                      </TableCell>
                    </TableRow>
                  ))}
                {matches?.map(({ daemonId, name, state, os, version }) => (
                  <TableRow key={daemonId} primaryAction>
                    <TableCell className="whitespace-normal">
                      <Button
                        data-row-primary
                        variant="link"
                        className="h-auto max-w-full p-0 text-left wrap-anywhere whitespace-normal text-foreground hover:text-primary"
                        onClick={() => open(daemonId)}
                      >
                        {name}
                      </Button>
                      {(os || version) && (
                        <div className="mt-1 flex flex-wrap gap-x-2 text-xs wrap-anywhere text-muted-foreground @2xl:hidden">
                          {os && <span>{os}</span>}
                          {version && <span className="font-mono">{version}</span>}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <DaemonStatus state={state} />
                    </TableCell>
                    <TableCell className="hidden @2xl:table-cell">{os ?? "—"}</TableCell>
                    <TableCell className="hidden font-mono text-xs wrap-anywhere whitespace-normal @2xl:table-cell">
                      {version ?? "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <DeleteDaemon
                          daemonId={daemonId}
                          name={name}
                          live={!!live}
                          refresh={refresh}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {matches?.length === 0 && (
                  <TableRow>
                    <TableCell className="h-28 text-center text-muted-foreground" colSpan={5}>
                      No matching daemons
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        )
      )}
    </section>
  );
}
