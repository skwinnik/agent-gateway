import { agentFixtures, fixtureId } from "./fixtures";
import type { Scenario } from "./session";
import type { BotAccount, BotManagement, ConnectionRecord } from "../resources";
import { claims, defaults } from "../telegram/policy";

export const botId = fixtureId(30);

export function botManagement({ botId, revision }: BotAccount): BotManagement {
  return {
    botId,
    revision,
    managerMode: false,
    status: "off",
    diagnostic: null,
    requestIds: [],
    managedBy: null,
    recoveryRequired: false,
  };
}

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
  const bots = [bot];
  const accounts = [botManagement(bot)];
  const connections = [connection];
  const getBot = (id: string) => bots.find((item) => item.botId === id)!;
  const accountFor = (id: string) => accounts.find((item) => item.botId === id)!;
  function recover(id: string) {
    const account = accountFor(id);
    const current = getBot(id);
    account.recoveryRequired = false;
    account.revision = ++current.revision;
    for (const pair of connections) {
      if (pair.botId === id) pair.revision = current.revision;
    }
    return current;
  }
  const readiness = (id: string) => ({
    revision: getBot(id).revision,
    checkedAt: "2026-03-10T09:30:18Z",
    results: [
      {
        checkId: "polling",
        scope: id,
        status: "warning" as const,
        message: "Polling starts when a connection is enabled.",
      },
    ],
  });
  return {
    daemons: [host],
    responses: {
      checkBot: readiness,
      checkConnection: (_agentId, id) => readiness(id),
      getBot,
      getBotManagement: () => ({ accounts }),
      setManagementMode(id, _revision, enabled) {
        const account = accountFor(id);
        account.managerMode = enabled;
        account.status = enabled ? "ready" : "off";
        account.diagnostic = null;
        if (!enabled) account.requestIds = [];
        return account;
      },
      recoverManagedToken: recover,
      rotateManagedToken: recover,
      listBots: () => ({ bots }),
      listAgents: () => ({ agents: [agent] }),
      getAgent: () => agent,
      listConversations: () => ({ conversations: [] }),
      editConnection(agentId, id, change) {
        const pair = connections.find((item) => item.agentId === agentId && item.botId === id)!;
        const current = getBot(id);
        if (change.settings) pair.settings = change.settings;
        if (change.enabled !== undefined) pair.enabled = change.enabled;
        pair.revision = ++current.revision;
        accountFor(id).revision = current.revision;
        current.status = pair.enabled ? "polling" : "idle";
        return pair;
      },
      listConnections: () => ({ connections }),
      getAssignments: (id) => ({
        botId: id,
        revision: getBot(id).revision,
        assignments: connections.filter((pair) => pair.botId === id).flatMap(claims),
      }),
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
