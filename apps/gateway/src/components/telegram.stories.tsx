import { agentFixtures, fixtureId } from "../catalog/fixtures";
import { fireEvent, within } from "@testing-library/dom";
import { page } from "../catalog/page";
import type { Scenario } from "../catalog/session";
import { agentLink, telegramBotLink } from "../navigation";
import type { BotAccount, ConnectionRecord, BotManagement, ManagedRequest } from "../resources";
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
      getBotManagement: () => ({ accounts: [management()] }),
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
    responses: {
      listBots: () => ({ bots: [] }),
      listAgents: () => ({ agents: [] }),
      getBotManagement: () => ({ accounts: [] }),
    },
  }),
});
export const Bots = page({ route, data: () => managed("manual") });
export const AgentIntegrations = page({ route: agentLink(agentFixtures().agent.agentId), data });
export const ConnectionSettings = page({
  route: agentLink(agentFixtures().agent.agentId, botId),
  data,
});
export const UsersAndGroups = { ...page({ route: directory, data }), name: "Users & Groups" };
export const FailedRead = page({ route: directory, data: () => data(true) });

function management(): BotManagement {
  return {
    botId,
    revision: 1,
    managerMode: false,
    status: "off",
    diagnostic: null,
    requestIds: [],
    managedBy: null,
    recoveryRequired: false,
  };
}
type State =
  | "manual"
  | "ready"
  | "error"
  | "waiting"
  | "matched"
  | "expired"
  | "changed"
  | "unavailable"
  | "uncertain";
const childId = fixtureId(31);
const requestId = fixtureId(32);
function managed(state: State, status: BotAccount["status"] = "idle"): Scenario {
  const scenario = data(),
    api = scenario.responses!;
  const manager = management();
  const original = api.listBots!().bots[0];
  const child: BotAccount = {
    ...original,
    botId: childId,
    identity: { ...original.identity, id: "200", usernames: ["developer_bot"] },
    connectedAgentIds: [],
  };
  const link: BotManagement = {
    ...management(),
    botId: childId,
    managedBy: {
      managerBotId: botId,
      reportedUserId: state === "changed" ? "76" : "55",
      userChanged: state === "changed",
    },
    recoveryRequired: state === "uncertain",
  };
  const connections = api.listConnections!(agentFixtures().agent.agentId).connections;
  original.status = status;
  connections[0].enabled = status !== "idle";
  if (status === "error") original.diagnostic = "Polling conflict. Stop the other consumer.";
  if (state === "changed") {
    child.connectedAgentIds = [connections[0].agentId];
    connections.push({ ...connections[0], botId: childId });
  }
  let linked = ["changed", "unavailable", "uncertain"].includes(state);
  manager.managerMode = state !== "manual" && state !== "unavailable";
  manager.status = state === "error" ? "error" : manager.managerMode ? "ready" : "off";
  if (state === "error") manager.diagnostic = "Polling conflict. Stop the other consumer.";
  let request: ManagedRequest = {
    requestId,
    botId,
    revision: 1,
    name: "Developer",
    username: "developer_bot",
    state: state === "matched" ? "matched" : state === "expired" ? "expired" : "waiting",
    expiresAt: new Date(Date.now() + 300000).toISOString(),
    registeredBotId: null,
    candidate:
      state === "matched"
        ? {
            telegramBotId: "200",
            creatorUserId: "55",
            name: "Developer",
            username: "developer_bot",
            creatorName: "Alex Morgan",
          }
        : null,
  };
  if (state === "matched" || state === "expired") manager.requestIds = [requestId];
  const recover = () => {
    link.recoveryRequired = false;
    link.revision = ++child.revision;
    return child;
  };
  return {
    ...scenario,
    responses: {
      ...api,
      listBots: () => ({ bots: linked ? [original, child] : [original] }),
      getBot: (id) => (id === botId ? original : child),
      checkBot: (id) => ({
        revision: id === botId ? original.revision : child.revision,
        checkedAt: new Date().toISOString(),
        results: [
          { checkId: "identity", scope: id, status: "ready", message: "Verified bot identity." },
          {
            checkId: "polling",
            scope: id,
            status:
              id === botId && (original.diagnostic || manager.diagnostic) ? "blocked" : "ready",
            message:
              (id === botId && (original.diagnostic || manager.diagnostic)) ||
              "No webhook detected. Use only one poller.",
          },
          {
            checkId: "private_topics",
            scope: id,
            status: "warning",
            message: "Enable topics in BotFather for separate private threads.",
          },
        ],
      }),
      listConnections: () => ({ connections }),
      getAssignments: (id) => ({
        botId: id,
        revision: id === botId ? original.revision : child.revision,
        assignments: claims(connections.find((c) => c.botId === id)!),
      }),
      getBotManagement: () => ({ accounts: linked ? [manager, link] : [manager] }),
      setManagementMode(_id, _revision, enabled) {
        manager.managerMode = enabled;
        manager.status = enabled ? "ready" : "off";
        manager.diagnostic = null;
        return manager;
      },
      startManagedRequest(_id, input) {
        request = { ...request, ...input, state: "waiting", candidate: null };
        manager.requestIds = [requestId];
        return { ...request, creationUrl: "about:blank#storybook-preview" };
      },
      getManagedRequest() {
        if (request.state === "expired") manager.requestIds = [];
        return request;
      },
      cancelManagedRequest() {
        request.state = "cancelled";
        manager.requestIds = [];
      },
      confirmManagedRequest() {
        request = { ...request, state: "confirmed", candidate: null, registeredBotId: childId };
        manager.requestIds = [];
        linked = true;
        return child;
      },
      createConnection(agentId, id) {
        const pair = {
          agentId,
          botId: id,
          enabled: false,
          revision: ++child.revision,
          settings: defaults(),
        };
        child.connectedAgentIds = [agentId];
        link.revision = child.revision;
        connections.push(pair);
        return pair;
      },
      recoverManagedToken: recover,
      rotateManagedToken: recover,
    },
  };
}
const agentRoute = agentLink(agentFixtures().agent.agentId);
const detail = telegramBotLink(botId),
  childDetail = telegramBotLink(childId);
export const ManualOnly = page({ route: detail, data: () => managed("manual") });
export const Connecting = page({ route: detail, data: () => managed("manual", "connecting") });
export const Polling = page({ route: detail, data: () => managed("manual", "polling") });
export const PollingError = page({ route: detail, data: () => managed("manual", "error") });
export const ConnectedAgents = page({
  route: telegramBotLink(botId, "agents"),
  data: () => managed("manual"),
});
export const NoConnectedAgents = page({
  route: telegramBotLink(childId, "agents"),
  data: () => managed("unavailable"),
});
export const ReadyManager = page({ route, data: () => managed("ready") });
export const ManagerError = page({ route: detail, data: () => managed("error") });
export const ChangedUser = page({ route: childDetail, data: () => managed("changed") });
export const UnavailableManager = page({ route: childDetail, data: () => managed("unavailable") });
export const UncertainRotation = page({ route: childDetail, data: () => managed("uncertain") });
export const AgentChangedUser = page({ route: agentRoute, data: () => managed("changed") });
async function openCreation() {
  const view = within(document.body);
  (await view.findByRole("button", { name: "Create managed bot" })).click();
  await view.findByLabelText("Bot name");
}
async function review() {
  const view = within(document.body);
  (await view.findByRole("button", { name: /Review request/ })).click();
  await view.findByText(/Requested @/);
}
export const CreateManagedBot = page({
  route,
  data: () => managed("ready"),
  prepare: openCreation,
});
export const Pending = page({
  route,
  data: () => managed("waiting"),
  async prepare() {
    await openCreation();
    const view = within(document.body);
    fireEvent.change(view.getByLabelText("Bot name"), { target: { value: "Developer" } });
    fireEvent.change(view.getByLabelText("Bot username"), { target: { value: "developer_bot" } });
    view.getByRole("button", { name: "Get creation link" }).click();
    await view.findByText("Open creation form in Telegram");
  },
});
export const Matched = page({ route, data: () => managed("matched"), prepare: review });
export const Expired = page({ route, data: () => managed("expired"), prepare: review });
export const AgentManagedRegistration = page({
  route: agentRoute,
  data: () => managed("matched"),
  async prepare() {
    const view = within(document.body);
    fireEvent.keyDown(await view.findByRole("button", { name: "Connect" }), { key: "Enter" });
    (await view.findByRole("menuitem", { name: "Telegram bot" })).click();
    await review();
  },
});
