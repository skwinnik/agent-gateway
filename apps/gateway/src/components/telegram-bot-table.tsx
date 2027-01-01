import { Fragment, useState } from "react";
import { ChevronDown, ChevronRight, CornerDownRight, Send } from "lucide-react";
import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@agent-gateway/ui-kit";
import type { BotAccount, BotManagement } from "../resources";
import { telegramBotLink } from "../navigation";
import { useRegistrationRows } from "./use-registration-rows";
import { LoadFailure } from "./loading";
import {
  hiddenAttention,
  type RegistrationRow,
  managementTones,
  pollingTones,
  botTree,
  type BotBranch,
} from "./telegram-tree";

type Props = {
  bots: BotAccount[];
  accounts: BotManagement[];
  names: Map<string, string>;
  refresh: () => Promise<void>;
  hasSummary: boolean;
  resume: (request: RegistrationRow) => void;
};

const rowClass =
  "@max-3xl:grid @max-3xl:grid-cols-[1fr_1.15fr_minmax(5rem,1fr)] @max-3xl:gap-x-2 @max-3xl:gap-y-2 @max-3xl:p-3 [&_td]:wrap-anywhere [&_td]:whitespace-normal @max-3xl:[&_td]:p-0 @3xl:[&_td]:px-4 @3xl:[&_td]:py-3";
const mobileLabel = "mb-0.5 block text-xs text-muted-foreground @3xl:hidden";

const operatingStatus = {
  idle: "Idle",
  connecting: "Connecting",
  polling: "Ready",
  error: "Not ready",
};

function OperatingStatus({ bot, management }: BotBranch) {
  const review = management?.managedBy?.userChanged;
  const recovery = management?.recoveryRequired;
  const failed = bot.status === "error";
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {failed || recovery ? (
        <Badge tone="danger">Not ready</Badge>
      ) : (
        !review && (
          <Badge className="whitespace-nowrap" tone={pollingTones[bot.status]}>
            {operatingStatus[bot.status]}
          </Badge>
        )
      )}
      {recovery && <span className="text-xs font-medium text-amber-800">Token recovery</span>}
      {review && <Badge tone="warning">Review connections</Badge>}
      {(bot.diagnostic || failed) && (
        <span className="basis-full text-xs text-destructive">
          {bot.diagnostic || "Polling failed"}
        </span>
      )}
    </div>
  );
}

function incomplete(node: BotBranch): boolean {
  return node.unresolved || node.children.some(incomplete);
}

function indent(depth: number) {
  return { paddingInlineStart: `min(${depth * 1.25}rem, 45%)` };
}

function RequestRow({
  row,
  depth,
  parent,
  resume,
  retry,
}: {
  row: RegistrationRow;
  depth: number;
  parent: string;
  resume: Props["resume"];
  retry: () => void;
}) {
  const review = row.state === "matched";
  return (
    <TableRow className={rowClass}>
      <TableCell className="@max-3xl:col-span-3">
        <div className="flex items-center gap-1.5" style={indent(depth)}>
          <CornerDownRight className="mx-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0">
            {row.username && (
              <Button
                variant="link"
                className="h-auto max-w-full justify-start p-0 wrap-anywhere whitespace-normal"
                aria-label={`Open request for @${row.username} under ${parent}`}
                onClick={() => resume(row)}
              >
                @{row.username}
              </Button>
            )}
            <div className="text-xs text-muted-foreground">
              Request<span className="sr-only"> under {parent}</span>
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell className="@max-3xl:col-span-3">
        {row.state === "loading" ? (
          <span role="status">Loading request…</span>
        ) : row.state === "unavailable" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="danger">Unavailable</Badge>
            <Button size="sm" variant="outline" onClick={retry}>
              Retry
            </Button>
          </div>
        ) : (
          <Badge tone={review ? "warning" : "info"}>
            {review ? "Review registration" : "Waiting for Telegram"}
          </Badge>
        )}
      </TableCell>
      {["Polling", "Management", "Agents"].map((column) => (
        <TableCell key={column} className="text-muted-foreground @max-3xl:hidden">
          —
        </TableCell>
      ))}
    </TableRow>
  );
}

export function TelegramBotTable({ bots, accounts, names, refresh, resume, hasSummary }: Props) {
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const { rows, retry } = useRegistrationRows(accounts, refresh);
  const roots = botTree(bots, accounts, rows);
  function toggle(id: string) {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function branch(node: BotBranch, depth: number, parent?: string) {
    const { bot, management, children, requests, unresolved } = node;
    const name = "@" + bot.identity.usernames[0];
    const expanded = !collapsed.has(bot.botId);
    const hidden = expanded ? 0 : hiddenAttention(node);
    const Icon = expanded ? ChevronDown : ChevronRight;
    const issue =
      bot.status === "error" ||
      bot.diagnostic ||
      management?.recoveryRequired ||
      management?.managedBy?.userChanged;
    const Leaf = parent ? CornerDownRight : Send;
    return (
      <Fragment key={bot.botId}>
        <TableRow className={rowClass}>
          <TableCell className={issue ? "@max-3xl:col-span-3" : "@max-3xl:col-span-2"}>
            <div className="flex items-center gap-1.5" style={indent(depth)}>
              {children.length || requests.length ? (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-expanded={expanded}
                  aria-label={(expanded ? "Collapse " : "Expand ") + name}
                  onClick={() => toggle(bot.botId)}
                  onKeyDown={(event) => {
                    if (event.key === (expanded ? "ArrowLeft" : "ArrowRight")) {
                      event.preventDefault();
                      toggle(bot.botId);
                    }
                  }}
                >
                  <Icon />
                </Button>
              ) : (
                <Leaf className="mx-1.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <a
                className="min-w-0 font-medium hover:text-primary hover:underline"
                href={telegramBotLink(bot.botId)}
              >
                {name}
              </a>
              {parent && <span className="sr-only">Managed by {parent}</span>}
            </div>
            {hidden > 0 && (
              <div className="ml-9 mt-1 text-xs font-medium text-amber-800" role="status">
                {hidden} {hidden === 1 ? "needs" : "need"} attention
              </div>
            )}
          </TableCell>
          <TableCell
            className={
              issue ? "@max-3xl:col-span-3" : "@max-3xl:justify-self-end @max-3xl:self-center"
            }
          >
            <OperatingStatus {...node} />
          </TableCell>
          <TableCell>
            <span className={mobileLabel}>Polling</span>
            <span className="inline-flex min-h-6 items-center capitalize">{bot.status}</span>
          </TableCell>
          <TableCell>
            <span className={mobileLabel}>Management</span>
            {unresolved || !management ? (
              "Unavailable"
            ) : management.managerMode || children.length || management.diagnostic ? (
              <Badge
                tone={managementTones[management.status]}
                className="whitespace-nowrap capitalize"
              >
                {management.status}
              </Badge>
            ) : (
              "—"
            )}
            {management?.diagnostic && (
              <p className="mt-1 text-xs text-destructive">{management.diagnostic}</p>
            )}
          </TableCell>
          <TableCell>
            <span className={mobileLabel}>Agents</span>
            <span className="inline-flex min-h-6 items-center">
              {bot.connectedAgentIds.length
                ? bot.connectedAgentIds.map((id) => names.get(id)).join(", ")
                : "—"}
            </span>
          </TableCell>
        </TableRow>
        {expanded && children.map((child) => branch(child, depth + 1, name))}
        {expanded &&
          requests.map((row) => (
            <RequestRow
              key={row.requestId}
              row={row}
              parent={name}
              depth={depth + 1}
              resume={resume}
              retry={retry}
            />
          ))}
      </Fragment>
    );
  }

  return (
    <>
      {hasSummary && roots.some(incomplete) && (
        <LoadFailure retry={refresh}>Some bot relationships are unavailable.</LoadFailure>
      )}
      <div className="@container overflow-hidden rounded-xl border shadow-xs">
        <Table aria-label="Telegram bots" className="table-fixed @max-3xl:block">
          <TableHeader className="bg-slate-50 @max-3xl:sr-only [&_th]:px-4 [&_th]:text-xs [&_th]:text-muted-foreground">
            <TableRow>
              <TableHead className="w-[32%]">Bot</TableHead>
              <TableHead className="w-[23%]">Status</TableHead>
              <TableHead className="w-[14%]">Polling</TableHead>
              <TableHead className="w-[16%]">Management</TableHead>
              <TableHead>Agents</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="@max-3xl:block">{roots.map((node) => branch(node, 0))}</TableBody>
        </Table>
      </div>
    </>
  );
}
