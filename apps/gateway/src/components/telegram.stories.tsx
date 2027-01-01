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
export const Bots = page({ route, data: tree });
export const ManualBotList = page({ route, data: () => managed("manual") });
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
  | "linked"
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
  let linked = ["linked", "changed", "unavailable", "uncertain"].includes(state);
  manager.managerMode = state !== "manual" && state !== "unavailable";
  manager.status = state === "error" ? "error" : manager.managerMode ? "ready" : "off";
  if (state === "error") manager.diagnostic = "Polling conflict. Stop the other consumer.";
  let request: ManagedRequest = {
    requestId,
    botId,
    revision: 1,
    name: "Developer",
    username: "developer_bot",
    state: state === "matched" ? "matched" : "waiting",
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
  if (["waiting", "matched", "expired"].includes(state)) manager.requestIds = [requestId];
  let expireOnOpen = false;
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
        if (state === "expired") {
          if (expireOnOpen) {
            request.state = "expired";
            manager.requestIds = [];
          }
          expireOnOpen = true;
        }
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
function tree(): Scenario {
  const scenario = managed("matched");
  const api = scenario.responses!;
  const listBots = api.listBots!;
  const getManagement = api.getBotManagement!;
  const studio = listBots().bots[0];
  const account = (number: number, username: string, status: BotAccount["status"]): BotAccount => ({
    ...studio,
    botId: fixtureId(number),
    identity: { ...studio.identity, id: String(number), usernames: [username] },
    status,
  });
  const team = account(33, "team_bot", "polling");
  const ops = account(34, "ops_bot", "idle");
  const support = account(35, "support_bot", "connecting");
  const teamRole: BotManagement = {
    ...management(),
    botId: team.botId,
    managerMode: true,
    status: "ready",
    managedBy: { managerBotId: botId, reportedUserId: "55", userChanged: false },
  };
  const opsRole: BotManagement = {
    ...management(),
    botId: ops.botId,
    recoveryRequired: true,
    managedBy: { managerBotId: team.botId, reportedUserId: "76", userChanged: true },
  };
  const supportRole = { ...management(), botId: support.botId };
  api.listBots = () => ({ bots: [...listBots().bots, team, ops, support] });
  api.getBotManagement = () => ({
    accounts: [...getManagement().accounts, teamRole, opsRole, supportRole],
  });
  api.getBot = (id) => api.listBots!().bots.find((bot) => bot.botId === id)!;
  const connections = api.listConnections!(studio.connectedAgentIds[0]).connections;
  for (const bot of [team, ops, support]) {
    connections.push({ ...connections[0], botId: bot.botId, enabled: bot.status !== "idle" });
  }
  const accountFor = (id: string) => api.getBotManagement!().accounts.find((a) => a.botId === id)!;
  api.setManagementMode = (id, _revision, enabled) => {
    const entry = accountFor(id);
    entry.managerMode = enabled;
    entry.status = enabled ? "ready" : "off";
    entry.diagnostic = null;
    if (!enabled) entry.requestIds = [];
    return entry;
  };
  api.rotateManagedToken = api.recoverManagedToken = (id) => {
    const entry = accountFor(id);
    const bot = api.getBot!(id);
    entry.recoveryRequired = false;
    entry.revision = ++bot.revision;
    return bot;
  };
  return scenario;
}

export const CollapsedBots = page({
  route,
  data: tree,
  async prepare() {
    const view = within(document.body);
    await view.findByText("Review registration");
    view.getByRole("button", { name: "Collapse @studio_bot" }).click();
    await view.findByText("2 need attention");
  },
});

export const RequestReadFailure = page({
  route,
  data() {
    const scenario = tree();
    const read = scenario.responses!.getManagedRequest!;
    let failed = false;
    scenario.responses!.getManagedRequest = (...args) => {
      if (!failed) {
        failed = true;
        throw new Error("Request unavailable");
      }
      return read(...args);
    };
    return scenario;
  },
});

export const ManagerUnavailableDuringReview = page({
  route,
  data() {
    const scenario = tree();
    const manager = scenario.responses!.getBotManagement!().accounts[0];
    manager.status = "error";
    manager.diagnostic = "Polling conflict. Stop the other consumer.";
    return scenario;
  },
  prepare: openRequest,
});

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
export const ReadyManager = page({ route, data: () => managed("linked") });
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
async function openRequest() {
  const view = within(document.body);
  (await view.findByRole("button", { name: /Open request for @developer_bot/ })).click();
  await view.findByText(/Requested @/);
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
export const CreationLink = page({
  route,
  data: () => managed("ready"),
  async prepare() {
    await openCreation();
    const view = within(document.body);
    fireEvent.change(view.getByLabelText("Bot name"), { target: { value: "Developer" } });
    fireEvent.change(view.getByLabelText("Bot username"), { target: { value: "developer_bot" } });
    view.getByRole("button", { name: "Get creation link" }).click();
    await view.findByText("Open creation form in Telegram");
  },
});
export const Pending = page({ route, data: () => managed("waiting") });
export const Matched = page({ route, data: () => managed("matched") });
export const ReviewRegistration = page({
  route,
  data: () => managed("matched"),
  prepare: openRequest,
});
export const Expired = page({ route, data: () => managed("expired"), prepare: openRequest });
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
