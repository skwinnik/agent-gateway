import { Fragment, useState, type ReactElement } from "react";
import { ChevronDown, ChevronRight, CornerDownRight } from "lucide-react";
import {
  Badge,
  Button,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tooltip,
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
  "@max-3xl:grid @max-3xl:grid-cols-[1fr_1.15fr_minmax(5rem,1fr)] @max-3xl:gap-x-2 @max-3xl:gap-y-1 @max-3xl:px-4 @max-3xl:py-2 @max-3xl:[&_td]:h-auto @max-3xl:[&_td]:p-0";
const mobileLabel = "block text-xs text-muted-foreground @3xl:hidden";

const operatingStatus = {
  idle: "Idle",
  connecting: "Connecting",
  polling: "Ready",
  error: "Not ready",
};

function Diagnostic({ children, reason }: { children: ReactElement; reason?: string | null }) {
  return reason ? <Tooltip content={reason}>{children}</Tooltip> : children;
}

function OperatingStatus({ bot, management, hidden }: BotBranch & { hidden: number }) {
  const recovery = management?.recoveryRequired;
  const failed = bot.status === "error" || recovery;
  const reason = [
    recovery && "Token recovery required. Open the bot to recover or replace its token.",
    bot.diagnostic || (bot.status === "error" && "Polling failed."),
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Diagnostic reason={reason}>
        <Badge
          variant="dot"
          className="whitespace-nowrap"
          tone={failed ? "danger" : pollingTones[bot.status]}
        >
          {failed ? "Not ready" : operatingStatus[bot.status]}
        </Badge>
      </Diagnostic>
      {management?.managedBy?.userChanged && (
        <Badge variant="dot" tone="warning">
          Review connections
        </Badge>
      )}
      {hidden > 0 && (
        <span className="text-xs font-medium text-amber-800" role="status">
          {hidden} {hidden === 1 ? "needs" : "need"} attention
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
            <Badge variant="dot" tone="danger">
              Unavailable
            </Badge>
            <Button size="sm" variant="outline" onClick={retry}>
              Retry
            </Button>
          </div>
        ) : (
          <Badge variant="dot" tone={review ? "warning" : "info"}>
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
      hidden > 0 ||
      bot.status === "error" ||
      bot.diagnostic ||
      management?.recoveryRequired ||
      management?.managedBy?.userChanged;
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
                parent && (
                  <CornerDownRight
                    className="mx-1.5 size-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                )
              )}
              <a
                className="min-w-0 font-medium hover:text-primary hover:underline"
                href={telegramBotLink(bot.botId)}
              >
                {name}
              </a>
              {parent && <span className="sr-only">Managed by {parent}</span>}
            </div>
          </TableCell>
          <TableCell
            className={
              issue ? "@max-3xl:col-span-3" : "@max-3xl:justify-self-end @max-3xl:self-center"
            }
          >
            <OperatingStatus {...node} hidden={hidden} />
          </TableCell>
          <TableCell>
            <span className={mobileLabel}>Polling</span>
            <span className="capitalize">{bot.status}</span>
          </TableCell>
          <TableCell>
            <span className={mobileLabel}>Management</span>
            {unresolved || !management ? (
              "Unavailable"
            ) : management.managerMode || children.length || management.diagnostic ? (
              <Diagnostic reason={management.diagnostic}>
                <Badge
                  variant="dot"
                  tone={managementTones[management.status]}
                  className="whitespace-nowrap capitalize"
                >
                  {management.status}
                </Badge>
              </Diagnostic>
            ) : (
              "—"
            )}
          </TableCell>
          <TableCell>
            <span className={mobileLabel}>Agents</span>
            {bot.connectedAgentIds.length
              ? bot.connectedAgentIds.map((id) => names.get(id)).join(", ")
              : "—"}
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
      <Table aria-label="Telegram bots" className="table-fixed @max-3xl:block">
        <TableHeader className="@max-3xl:sr-only">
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
    </>
  );
}
