import { agentFixtures, fixtureId } from "../catalog/fixtures";
import { page } from "../catalog/page";
import type { Scenario } from "../catalog/session";
import { agentLink } from "../navigation";
import type { BotAccount, ConnectionRecord } from "../resources";
import { claims, defaults } from "../telegram/policy";

export default { title: "Pages/Telegram" };

const route = "#/gateways/telegram";
const directory = route + "/users-groups";
const botId = fixtureId(30);

function data(failFirstRead = false): Scenario {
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
  return {
    daemons: [host],
    responses: {
      listBots: () => ({ bots: [bot] }),
      listAgents: () => ({ agents: [agent] }),
      getAgent: () => agent,
      listConversations: () => ({ conversations: [] }),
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

export const Empty = page({
  route,
  data: () => ({
    responses: { listBots: () => ({ bots: [] }), listAgents: () => ({ agents: [] }) },
  }),
});
export const Bots = page({ route, data });
export const AgentIntegrations = page({ route: agentLink(agentFixtures().agent.agentId), data });
export const ConnectionSettings = page({
  route: agentLink(agentFixtures().agent.agentId, botId),
  data,
});
export const UsersAndGroups = { ...page({ route: directory, data }), name: "Users & Groups" };
export const FailedRead = page({ route: directory, data: () => data(true) });
