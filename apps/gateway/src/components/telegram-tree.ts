import type { BotAccount, BotManagement, ManagedRequest } from "../resources";

export type RegistrationRow = Pick<ManagedRequest, "botId" | "requestId"> & {
  state: "loading" | "unavailable" | "waiting" | "matched";
  username?: string;
};

export type BotBranch = {
  requests: RegistrationRow[];
  bot: BotAccount;
  management?: BotManagement;
  unresolved: boolean;
  children: BotBranch[];
};

export function botTree(
  bots: BotAccount[],
  accounts: BotManagement[],
  requests = new Map<string, RegistrationRow[]>(),
): BotBranch[] {
  const management = new Map(accounts.map((a) => [a.botId, a]));
  const pending = new Map(bots.map((bot) => [bot.botId, bot]));
  const groups = new Map<string, BotAccount[]>();
  const roots: BotAccount[] = [];

  for (const bot of pending.values()) {
    const parent = management.get(bot.botId)?.managedBy?.managerBotId;
    if (!parent || !pending.has(parent)) roots.push(bot);
    else {
      const siblings = groups.get(parent) ?? [];
      siblings.push(bot);
      groups.set(parent, siblings);
    }
  }

  function visit(bot: BotAccount, detached = false): BotBranch {
    pending.delete(bot.botId);
    const account = management.get(bot.botId);
    const children: BotBranch[] = [];
    for (const child of groups.get(bot.botId) ?? []) {
      if (pending.has(child.botId)) children.push(visit(child));
    }
    return {
      bot,
      management: account,
      requests: requests.get(bot.botId) ?? [],
      unresolved: detached || account?.revision !== bot.revision,
      children,
    };
  }

  const tree = roots.map((bot) => visit(bot, !!management.get(bot.botId)?.managedBy));
  // A cycle in an inconsistent snapshot has no root. Keep its accounts reachable.
  for (const bot of pending.values()) tree.push(visit(bot, true));
  return tree;
}

export function hiddenAttention(node: BotBranch): number {
  const requests = node.requests.filter((r) => r.state === "matched" || r.state === "unavailable");
  return node.children.reduce((sum, child) => sum + attentionCount(child), requests.length);
}

function attentionCount(node: BotBranch): number {
  const { bot, management, unresolved } = node;
  const needsAttention =
    unresolved ||
    bot.status === "error" ||
    management?.status === "error" ||
    management?.recoveryRequired ||
    management?.managedBy?.userChanged;
  return hiddenAttention(node) + (needsAttention ? 1 : 0);
}

export const pollingTones = {
  idle: "neutral",
  connecting: "warning",
  polling: "success",
  error: "danger",
} as const;

export const managementTones = {
  off: "neutral",
  connecting: "info",
  ready: "success",
  error: "danger",
} as const;
