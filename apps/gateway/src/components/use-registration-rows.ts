import { useEffect, useRef, useState } from "react";
import { client } from "../client";
import type { BotManagement } from "../resources";
import type { RegistrationRow } from "./telegram-tree";

// Include requests in collapsed branches so their attention counts stay current.
export function useRegistrationRows(accounts: BotManagement[], refresh: () => Promise<void>) {
  const [results, setResults] = useState(new Map<string, RegistrationRow | null>());
  const [attempt, retry] = useState(0);
  const closed = useRef(new Set<string>());

  useEffect(() => {
    let current = true;
    let refreshing = false;
    const keys = new Set<string>();
    for (const { botId, requestIds } of accounts) {
      for (const requestId of requestIds) {
        const key = botId + "/" + requestId;
        keys.add(key);
        if (closed.current.has(key)) continue;
        void read(botId, requestId, key);
      }
    }
    for (const key of closed.current) if (!keys.has(key)) closed.current.delete(key);
    setResults((previous) =>
      previous.size ? new Map([...previous].filter(([key]) => keys.has(key))) : previous,
    );

    async function read(botId: string, requestId: string, key: string) {
      let row: RegistrationRow | null;
      try {
        const { state, username, registeredBotId } = await client.getManagedRequest(
          botId,
          requestId,
        );
        if (!current) return;
        if (state === "waiting" || state === "matched") {
          row = { botId, requestId, username, state };
        } else {
          // A request can finish between the summary and detail reads.
          closed.current.add(key);
          row = null;
          const listed = registeredBotId && accounts.some((a) => a.botId === registeredBotId);
          if (!refreshing && !listed) {
            refreshing = true;
            void refresh();
          }
        }
      } catch {
        if (!current) return;
        row = { botId, requestId, state: "unavailable" };
      }
      setResults((previous) => new Map(previous).set(key, row));
    }
    return () => {
      current = false;
    };
  }, [accounts, refresh, attempt]);

  const rows = new Map<string, RegistrationRow[]>();
  for (const { botId, requestIds } of accounts) {
    const group: RegistrationRow[] = [];
    for (const requestId of requestIds) {
      const row = results.get(botId + "/" + requestId);
      if (row !== null) group.push(row ?? { botId, requestId, state: "loading" });
    }
    rows.set(botId, group);
  }
  return { rows, retry: () => retry((n) => n + 1) };
}
