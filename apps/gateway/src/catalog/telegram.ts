import { agentFixtures, fixtureId } from "./fixtures";
import type { Scenario } from "./session";
import type { BotAccount, ConnectionRecord } from "../resources";
import { claims, defaults } from "../telegram/policy";

export const botId = fixtureId(30);

export function telegramScenario(failFirstRead = false): Scenario {
  const { host, agent } = agentFixtures();
  const bot: BotAccount = {
    botId,
    revision: 1,
    identity: {
      id: "100",
      usernames: ["studio_bot"],
      privacy: true,
      privateTopics: false,
      canJoin: true,
    },
    connectedAgentIds: [agent.agentId],
    status: "idle",
    diagnostic: null,
  };
  const connection: ConnectionRecord = {
    botId,
    revision: bot.revision,
    agentId: agent.agentId,
    enabled: false,
    settings: { ...defaults(), private: { enabled: true, users: ["12"] } },
  };
  const readiness = () => ({
    revision: bot.revision,
    checkedAt: "2026-03-10T09:30:18Z",
    results: [
      {
        checkId: "polling",
        scope: botId,
        status: "warning" as const,
        message: "Polling starts when a connection is enabled.",
      },
    ],
  });
  return {
    daemons: [host],
    responses: {
      checkBot: readiness,
      checkConnection: readiness,
      listBots: () => ({ bots: [bot] }),
      listAgents: () => ({ agents: [agent] }),
      getAgent: () => agent,
      listConversations: () => ({ conversations: [] }),
      editConnection(_agentId, _botId, change) {
        if (change.settings) connection.settings = change.settings;
        if (change.enabled !== undefined) connection.enabled = change.enabled;
        bot.revision++;
        connection.revision = bot.revision;
        bot.status = connection.enabled ? "polling" : "idle";
        return connection;
      },
      listConnections: () => ({ connections: [connection] }),
      getAssignments: () => ({ botId, revision: bot.revision, assignments: claims(connection) }),
      getDirectory() {
        if (failFirstRead) {
          failFirstRead = false;
          throw new Error("Directory unavailable");
        }
        return {
          users: [
            { userId: "12", name: "Anna" },
            { userId: "16", name: "Kai" },
          ],
          groups: [
            {
              chatId: "-10",
              name: "Engineering",
              topics: [
                { topicId: "general", name: "General" },
                { topicId: "8", name: "Deployments" },
              ],
            },
          ],
        };
      },
    },
  };
}
