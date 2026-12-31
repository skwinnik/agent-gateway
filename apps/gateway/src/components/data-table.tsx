import { useState } from "react";
import { Monitor } from "lucide-react";
import type { Daemon } from "../contract";
import { DeleteDaemon } from "./delete-daemon";
import {
  Badge,
  Button,
  SearchInput,
  SegmentedControl,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@agent-gateway/ui-kit";

const badges = { pending: "warning", online: "success", offline: "neutral" } as const;

export function DataTable({
  daemons,
  open,
  live,
  refresh,
}: {
  daemons: Daemon[];
  open: (id: string) => void;
  live: boolean;
  refresh: () => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const matches = daemons.filter(
    ({ name, daemonId, state }) =>
      (status === "all" || status === state) &&
      (name + " " + daemonId).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <SegmentedControl
          label="Daemon status"
          options={["all", "online", "pending", "offline"]}
          value={status}
          onChange={setStatus}
        />
        <SearchInput
          className="w-full sm:w-60"
          label="Search daemons"
          placeholder="Search by name or ID"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="@container overflow-hidden rounded-xl border shadow-xs">
        <Table aria-label="Daemons" className="table-fixed">
          <TableHeader className="bg-slate-50 [&_th]:px-4 [&_th]:text-xs [&_th]:text-muted-foreground">
            <TableRow>
              <TableHead className="@xl:w-[34%] @2xl:w-[39%]">Daemon</TableHead>
              <TableHead className="w-27 @2xl:w-30">Status</TableHead>
              <TableHead className="hidden @xl:table-cell">OS</TableHead>
              <TableHead className="hidden @xl:table-cell">Version</TableHead>
              <TableHead className="w-15 @xl:w-36">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {matches.map(({ daemonId, name, state, os, version }) => (
              <TableRow key={daemonId} className="[&_td]:px-4 [&_td]:py-4">
                <TableCell className="whitespace-normal">
                  <div className="flex items-center gap-3">
                    <span className="hidden size-9 shrink-0 place-items-center rounded-lg border bg-slate-50 text-slate-500 lg:grid">
                      <Monitor className="size-4.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium wrap-anywhere">{name}</div>
                      <div className="mt-1 font-mono text-xs break-all text-muted-foreground">
                        {daemonId}
                      </div>
                      {os && (
                        <div className="mt-1 text-xs wrap-anywhere text-muted-foreground @xl:hidden">
                          {os} · {version}
                        </div>
                      )}
                      <Button
                        variant="link"
                        className="px-0 @xl:hidden"
                        onClick={() => open(daemonId)}
                      >
                        Runtimes
                      </Button>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <Badge tone={badges[state]} className="capitalize">
                    {state}
                  </Badge>
                </TableCell>
                <TableCell className="hidden @xl:table-cell">{os ?? "—"}</TableCell>
                <TableCell className="hidden font-mono text-xs wrap-anywhere whitespace-normal @xl:table-cell">
                  {version ?? "—"}
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="hidden @xl:inline-flex"
                      onClick={() => open(daemonId)}
                    >
                      Runtimes
                    </Button>
                    <DeleteDaemon daemonId={daemonId} name={name} live={live} refresh={refresh} />
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {!matches.length && (
              <TableRow>
                <TableCell className="h-36 text-center text-muted-foreground" colSpan={5}>
                  No matching daemons
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
