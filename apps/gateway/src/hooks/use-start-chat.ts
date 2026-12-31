import { useState } from "react";
import { client } from "../client";
import { chatLink } from "../navigation";

export function useStartChat(reload: () => Promise<void>) {
  const [starting, setStarting] = useState<string>();
  const [error, setError] = useState("");
  async function start(agentId: string) {
    if (starting) return;
    setStarting(agentId);
    setError("");
    try {
      const chat = await client.createConversation(agentId);
      location.hash = chatLink(chat.conversationId);
    } catch {
      setError("Could not confirm creation. Check Chats before trying again.");
      void reload();
    } finally {
      setStarting(undefined);
    }
  }

  return { start, starting, error };
}
