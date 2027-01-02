import { ManagementError } from "../client-errors";
import { agentFixtures, daemonFixtures, fixtureId } from "./fixtures";
import type { Scenario } from "./session";
import type { BotAccount, BotManagement, ConnectionRecord } from "../resources";
import { claims, defaults, type Group } from "../telegram/policy";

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
  const getConnection = (agentId: string, id: string) =>
    connections.find((c) => c.agentId === agentId && c.botId === id)!;
  const accountFor = (id: string) => accounts.find((item) => item.botId === id)!;
  function advanceRevision(id: string) {
    const account = accountFor(id);
    const current = getBot(id);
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
      setManagementMode(id, revision, enabled) {
        if (revision !== getBot(id).revision) throw new Error("Account changed");
        advanceRevision(id);
        const account = accountFor(id);
        account.managerMode = enabled;
        account.status = enabled ? "ready" : "off";
        account.diagnostic = null;
        if (!enabled) account.requestIds = [];
        return account;
      },
      editBot: advanceRevision,
      rotateManagedToken: advanceRevision,
      listBots: () => ({ bots }),
      listAgents: () => ({ agents: [agent] }),
      getAgent: () => agent,
      listConversations: () => ({ conversations: [] }),
      getConnection,
      deleteConnection(agentId, id, revision) {
        const bot = getBot(id);
        const pair = getConnection(agentId, id);
        if (!pair || revision !== bot.revision) throw new Error("Connection changed");
        connections.splice(connections.indexOf(pair), 1);
        bot.connectedAgentIds = bot.connectedAgentIds.filter((value) => value !== agentId);
        advanceRevision(id);
        if (!connections.some((c) => c.botId === id && c.enabled)) bot.status = "idle";
      },
      editConnection(agentId, id, change) {
        const pair = getConnection(agentId, id);
        const current = getBot(id);
        if (change.revision !== current.revision) throw new Error("Connection changed");
        for (const move of change.moves ?? []) {
          const saved = getConnection(move.fromAgentId, id).settings;
          if (move.kind === "private")
            saved.private.users = saved.private.users.filter((user) => user !== move.userId);
          else {
            const group = saved.groups.find((g) => g.chatId === move.chatId)!;
            if (move.kind === "all") group.topicScope = "selected";
            else group.topics = group.topics.filter((t) => t.topicId !== move.topicId);
          }
        }
        if (change.settings) pair.settings = change.settings;
        if (change.enabled !== undefined) pair.enabled = change.enabled;
        advanceRevision(id);
        current.status = connections.some((c) => c.botId === id && c.enabled) ? "polling" : "idle";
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

export function connectedAgentsScenario(): Scenario {
  const scenario = telegramScenario();
  const api = scenario.responses!;
  const { agent, other } = agentFixtures();
  const { offline } = daemonFixtures();
  const reviewer = {
    ...agent,
    name: "Reviewer",
    agentId: fixtureId(12),
    daemonId: offline.daemonId,
  };
  const agents = [agent, other, reviewer];
  const bot = api.getBot!(botId);
  const pairs = api.listConnections!(agent.agentId).connections;
  for (const agentId of [other.agentId, reviewer.agentId, fixtureId(13)]) {
    bot.connectedAgentIds.push(agentId);
    pairs.push({ ...pairs[0], agentId, settings: defaults() });
  }
  return {
    ...scenario,
    daemons: [...scenario.daemons!, offline],
    responses: {
      ...api,
      listAgents: () => ({ agents }),
      getAgent(id) {
        const current = agents.find((a) => a.agentId === id);
        if (!current) throw new ManagementError("agent_not_found", "Deleted agent");
        return current;
      },
      listConnections: (id) => ({ connections: pairs.filter((c) => c.agentId === id) }),
    },
  };
}

export type AssignmentExample = "private" | "group" | "topic" | "inactive" | "mixed" | "release";

export function assignmentScenario(example: AssignmentExample): Scenario {
  const scenario = telegramScenario();
  const api = scenario.responses!;
  const target = api.getAgent!(fixtureId(10));
  target.name = "Gateway Coder";
  const owner = { ...target, agentId: fixtureId(11), name: "Agent" };
  const bot = api.getBot!(botId);
  bot.status = "polling";
  bot.connectedAgentIds.push(owner.agentId);
  const pairs = api.listConnections!(target.agentId).connections;
  const destination = pairs[0];
  destination.enabled = true;
  const source: ConnectionRecord = {
    ...destination,
    agentId: owner.agentId,
    enabled: example !== "inactive",
    settings: { ...defaults(), private: { enabled: example !== "inactive", users: ["17"] } },
  };
  const group: Group = {
    chatId: "-10",
    topicScope: "all",
    response: "addressed",
    audience: { kind: "selected", users: ["12", "16"] },
    topics: [
      { topicId: "general" },
      { topicId: "8", audience: { kind: "selected", users: ["16"] } },
    ],
  };
  if (example === "mixed" || example === "release") {
    destination.settings.groups = [
      { ...group, topicScope: "selected", topics: [{ topicId: "general" }] },
    ];
    if (example === "mixed") source.settings.groups = [{ ...group, topics: [] }];
  } else source.settings.groups = [group];
  pairs.push(source);
  const directory = api.getDirectory!();
  directory.users.push({ userId: "17", name: "Pavel" });
  const agents = example === "inactive" ? [target] : [target, owner];
  return {
    ...scenario,
    responses: {
      ...api,
      listAgents: () => ({ agents }),
      getAgent: (id) => agents.find((a) => a.agentId === id)!,
      getDirectory: () => directory,
      listConnections: (id) => ({ connections: pairs.filter((c) => c.agentId === id) }),
    },
  };
}
