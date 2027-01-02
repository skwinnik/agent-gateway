import { useSyncExternalStore } from "react";
import { filters, resourceId, type Filters } from "./resources";

function subscribe(update: () => void) {
  window.addEventListener("hashchange", update);
  return () => window.removeEventListener("hashchange", update);
}

export function useNavigation() {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const [path, query] = hash.split("?");
  const [, section, item, botId] = path.split("/");
  const telegram = section === "gateways" && item === "telegram";
  const id = telegram ? botId : item;
  const page: keyof typeof links =
    telegram && botId === "users-groups"
      ? "telegram-directory"
      : telegram
        ? "telegram"
        : section === "agents" || section === "chats" || section === "providers"
          ? section
          : "daemons";
  const search = new URLSearchParams(query);
  const values = filters.safeParse(page === "chats" ? Object.fromEntries(search) : {});
  const configuration = page === "agents" && search.get("tab") === "config";
  const { archived, ...rest } = values.data ?? {};
  return {
    page,
    configuration,
    botAgents: page === "telegram" && search.get("tab") === "agents",
    connectionId:
      page === "agents" && !configuration
        ? resourceId.safeParse(search.get("bot")).data
        : undefined,
    returnAgentId: telegram ? resourceId.safeParse(search.get("agent")).data : undefined,
    id: resourceId.safeParse(id).data,
    filters: { ...rest, archived: archived === "true" },
  };
}

export function chatLink(id?: string, filters: Filters = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) search.set(key, String(value));
  return "#/chats" + (id ? "/" + id : "") + (search.size ? "?" + search : "");
}

export function agentLink(agentId: string, botId?: string) {
  return "#/agents/" + agentId + (botId ? "?bot=" + botId : "");
}

export function telegramBotLink(botId: string, tab: "configure" | "agents" = "configure") {
  return links.telegram.href + "/" + botId + (tab === "agents" ? "?tab=agents" : "");
}

export const links = {
  daemons: { label: "Daemons", href: "#/" },
  providers: { label: "Providers", href: "#/providers" },
  agents: { label: "Agents", href: "#/agents" },
  chats: { label: "Chats", href: "#/chats" },
  telegram: { label: "Telegram", href: "#/gateways/telegram" },
  "telegram-directory": {
    label: "Users & Groups",
    href: "#/gateways/telegram/users-groups",
  },
};
