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
  const page = telegram
    ? "telegram"
    : section === "agents" || section === "chats"
      ? section
      : "daemons";
  const values = filters.safeParse(Object.fromEntries(new URLSearchParams(query)));
  const { archived, ...rest } = values.data ?? {};
  return {
    page,
    id: resourceId.safeParse(id).data,
    filters: { ...rest, archived: archived === "true" },
  };
}

export function chatLink(id?: string, filters: Filters = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) search.set(key, String(value));
  return "#/chats" + (id ? "/" + id : "") + (search.size ? "?" + search : "");
}
