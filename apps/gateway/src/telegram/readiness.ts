import { effective } from "./policy";
import { z } from "zod";
import { HistoryError } from "../history";
import type { Bots } from "./bots";
import type { Readiness } from "../resources";

export async function check(bots: Bots, id: string, agentId?: string): Promise<Readiness> {
  const b = bots.get(id);
  const pair = b.connections.find((c) => c.agentId === agentId);
  if (agentId) {
    bots.history.agent(agentId);
    if (!pair) throw new HistoryError("telegram_connection_not_found");
  }
  const results: Readiness["results"] = [];
  function add(
    checkId: string,
    scope: string,
    status: Readiness["results"][number]["status"],
    message: string,
    agentId?: string,
  ) {
    results.push({ checkId, scope, status, message, agentId });
  }
  let token: string | undefined, issue: string | undefined;
  try {
    token = bots.token(id);
  } catch (error) {
    if (!(error instanceof HistoryError && error.code === "telegram_key_unavailable")) throw error;
    issue = error.message;
  }
  const verified = token && (await bots.api.verify(token).catch(() => undefined));
  const me = verified && verified.id === b.identity.id ? verified : undefined;
  const read = async (method: string, body: object = {}) =>
    token && me ? bots.api.call(token, method, body).catch(() => undefined) : undefined;
  const webhook = z.object({ url: z.string() }).safeParse(await read("getWebhookInfo")).data;
  add(
    "identity",
    id,
    me ? "ready" : "blocked",
    me ? "Verified bot identity." : (issue ?? "Verify the token and network connection."),
  );
  add(
    "polling",
    id,
    !webhook
      ? "unknown"
      : webhook.url || b.diagnostic === "Polling conflict. Stop the other consumer."
        ? "blocked"
        : "ready",
    !webhook
      ? "Check connectivity and retry."
      : webhook.url
        ? "Remove the webhook before polling."
        : b.diagnostic === "Polling conflict. Stop the other consumer."
          ? b.diagnostic
          : "No webhook detected. Use only one poller.",
  );
  add(
    "private_topics",
    id,
    me?.privateTopics ? "ready" : me?.privateTopics === false ? "warning" : "unknown",
    me?.privateTopics
      ? "Private topics enabled."
      : "Enable topics in BotFather for separate private threads.",
  );
  if (pair) {
    const configured = { connections: [{ ...pair, enabled: true }] };
    for (const g of pair.settings.groups) {
      const chat_id = g.chatId;
      const topics = g.topics.map((t) => t.topicId);
      if (g.topicScope === "all") topics.unshift("root");
      if (!topics.length) continue;
      const member = z
        .object({
          status: z.enum(["creator", "administrator", "member", "restricted", "left", "kicked"]),
        })
        .safeParse(await read("getChatMember", { chat_id, user_id: Number(b.identity.id) })).data;
      const chat = z
        .object({
          available_reactions: z.array(z.object({ emoji: z.string().optional() })).optional(),
        })
        .safeParse(await read("getChat", { chat_id })).data;
      const admin = member?.status === "administrator" || member?.status === "creator";
      for (const topicId of topics) {
        const location = { chatId: chat_id, topicId, private: false };
        const policy = effective(configured, location)!;
        const scope = chat_id + "/" + (topicId === "root" ? "all" : topicId);
        const original =
          policy.busy === "steer" &&
          policy.steering.triggers !== "any" &&
          policy.steering.triggers.includes("original");
        const limited = !admin && me?.privacy !== false && (original || policy.response === "all");
        const missing = member && ["left", "kicked"].includes(member.status);
        add(
          "group_delivery",
          scope,
          missing
            ? "blocked"
            : !member
              ? "unknown"
              : limited || member.status === "restricted"
                ? "warning"
                : "ready",
          missing
            ? "Add the bot to the group."
            : !member
              ? "Check bot membership and retry."
              : limited
                ? "Privacy mode may hide plain text and original replies. Disable it in BotFather and re-add the bot."
                : "Check group permissions if messages are missing.",
          agentId,
        );
        add(
          "reviewers",
          scope,
          admin ? "ready" : member ? "warning" : "unknown",
          admin
            ? "Administrator membership verified."
            : "Make the bot an administrator to verify members reliably or review in Chats.",
          agentId,
        );
        const reactions =
          chat &&
          (!chat.available_reactions ||
            ["✍", "👀", "⚡"].every((e) =>
              chat.available_reactions?.some((r) => r.emoji?.replace("️", "") === e),
            ));
        add(
          "reactions",
          scope,
          !chat ? "unknown" : reactions ? "ready" : "warning",
          reactions
            ? "Feedback reactions allowed."
            : "Allow feedback reactions or use /status and /queue.",
          agentId,
        );
      }
    }
    const agent = pair.agentId;
    if (!bots.history.agent(agent).available) {
      add(
        "steering",
        agent,
        "blocked",
        "Agent unavailable. Repair the agent or move its assignments.",
        agent,
      );
    } else {
      const observed = bots.db
        .prepare(
          `SELECT s.supported FROM telegramSteering s JOIN turns t USING(turnId) JOIN conversations c USING(conversationId) JOIN agents a USING(agentId) WHERE c.agentId=? AND c.environmentRevision=a.environmentRevision ORDER BY t.rowid DESC LIMIT 1`,
        )
        .get(agent);
      add(
        "steering",
        agent,
        observed?.supported ? "ready" : observed ? "warning" : "unknown",
        observed?.supported
          ? "Last live session supported Steer."
          : "Queue applies until a compatible live session confirms Steer.",
        agent,
      );
    }
  }
  bots.get(id, b.revision);
  return { revision: b.revision, checkedAt: new Date(bots.now()).toISOString(), results };
}
