import { mcpResponses } from "../catalog/mcp";
import { ManagementError } from "../client-errors";
import { fireEvent, waitFor, within } from "@testing-library/dom";
import { agentFixtures, fixtureId } from "../catalog/fixtures";
import { page } from "../catalog/page";
import type { Scenario } from "../catalog/session";
import { agentLink, links, telegramBotLink } from "../navigation";
import {
  botId,
  botManagement,
  assignmentScenario,
  type AssignmentExample,
  connectedAgentsScenario,
  telegramScenario as data,
} from "../catalog/telegram";
import type { BotAccount, BotManagement, ManagedRequest } from "../resources";
import { defaults } from "../telegram/policy";

export default { title: "Pages/Telegram" };

const route = links.telegram.href;
const directory = links["telegram-directory"].href;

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
export const BotDetails = page({
  route: telegramBotLink(botId),
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Check readiness" })).click();
    await view.findByText(/Polling starts/);
  },
});
async function openAddMenu() {
  const view = within(document.body);
  fireEvent.keyDown(await view.findByRole("button", { name: "Add bot" }), { key: "Enter" });
  return within(await view.findByRole("menu"));
}
export const AddBotMenu = page({
  route,
  data: () => managed("manual"),
  async prepare() {
    const menu = await openAddMenu();
    await menu.findByText(/Requires a ready manager/);
  },
});
export const ReadyManagerMenu = page({
  route,
  data: () => managed("ready"),
  async prepare() {
    const menu = await openAddMenu();
    await menu.findByRole("menuitem", { name: "Create managed bot" });
  },
});
export const AddBot = page({
  route,
  data,
  async prepare() {
    const view = within(document.body);
    (await openAddMenu()).getByRole("menuitem", { name: "Add by token" }).click();
    await view.findByLabelText("Bot token");
  },
});
export const AgentGateways = page({
  route: agentLink(agentFixtures().agent.agentId),
  data: () => {
    const scenario = tree();
    return { ...scenario, responses: { ...scenario.responses, ...mcpResponses() } };
  },
});
export const ConnectionSettings = page({
  route: agentLink(agentFixtures().agent.agentId, botId),
  data: () => {
    const scenario = data();
    return { ...scenario, responses: { ...scenario.responses, ...mcpResponses() } };
  },
});
function assignmentReview(example: AssignmentExample) {
  return page({
    route: agentLink(agentFixtures().agent.agentId, botId),
    data: () => assignmentScenario(example),
    async prepare() {
      const view = within(document.body);
      async function choose(label: string, option: string) {
        const picker = await view.findByRole("combobox", { name: label });
        await waitFor(() => {
          if (picker.hasAttribute("disabled")) throw Error("Loading choices");
        });
        fireEvent.keyDown(picker, { key: "ArrowDown" });
        const list = within(await view.findByRole("listbox"));
        fireEvent.click(await list.findByRole("option", { name: option }));
      }
      if (example === "mixed" || example === "release") {
        (await view.findByRole("button", { name: "Remove topic" })).click();
      }
      if (example === "group" || example === "topic") {
        await choose("Choose group", "Engineering");
        if (example === "group") {
          await choose("Topic scope", "All topics");
          await choose("Allowed users", "Everyone");
        } else await choose("Choose topic", "Deployments");
      } else if (example !== "release") await choose("Private users", "Pavel");
      (
        await view.findByRole("button", {
          name: example === "release" ? "Review release" : "Review move",
        })
      ).click();
      await view.findByRole("dialog");
    },
  });
}
export const PrivateMove = assignmentReview("private");
export const GroupMove = assignmentReview("group");
export const TopicMove = assignmentReview("topic");
export const InactiveOwner = assignmentReview("inactive");
export const MixedRelease = assignmentReview("mixed");
export const NoSuccessor = assignmentReview("release");

export const UsersAndGroups = { ...page({ route: directory, data }), name: "Users & Groups" };
export const FailedRead = page({ route: directory, data: () => data(true) });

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
  | "uncertain"
  | "synchronized"
  | "failedSync";
const childId = fixtureId(31);
const requestId = fixtureId(32);
function managed(state: State, status: BotAccount["status"] = "idle"): Scenario {
  const scenario = data(),
    api = scenario.responses!;
  const { bots } = api.listBots!();
  const { accounts } = api.getBotManagement!();
  const [original] = bots;
  const [manager] = accounts;
  const child: BotAccount = {
    ...original,
    botId: childId,
    identity: { ...original.identity, id: "200", usernames: ["developer_bot"] },
    connectedAgentIds: [],
  };
  const link: BotManagement = {
    ...botManagement(child),
    managedBy: {
      managerBotId: botId,
      reportedUserId: state === "changed" ? "76" : "55",
      userChanged: state === "changed",
    },
  };
  const connections = api.listConnections!(agentFixtures().agent.agentId).connections;
  original.status = status;
  connections[0].enabled = status !== "idle";
  if (status === "error") original.diagnostic = "Polling conflict. Stop the other consumer.";
  if (["changed", "uncertain", "synchronized", "failedSync"].includes(state)) {
    const active = state !== "changed";
    child.connectedAgentIds = [connections[0].agentId];
    child.status = active ? "polling" : "idle";
    if (state === "synchronized") link.revision = ++child.revision;
    if (state === "failedSync") {
      child.status = "error";
      child.diagnostic = "Token synchronization failed. Check the manager and rotate the token.";
    }
    connections.push({
      ...connections[0],
      botId: childId,
      revision: child.revision,
      enabled: active,
    });
  }
  function register() {
    if (!bots.includes(child)) {
      bots.push(child);
      accounts.push(link);
    }
  }
  if (state === "linked" || state === "unavailable" || child.connectedAgentIds.length) register();
  let uncertain = state === "uncertain";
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
  return {
    ...scenario,
    responses: {
      ...api,
      rotateManagedToken(...args) {
        const account = api.rotateManagedToken!(...args);
        if (uncertain) {
          uncertain = false;
          throw new ManagementError("telegram_rotation_uncertain", "Rotation unconfirmed.");
        }
        account.diagnostic = null;
        if (account.status === "error") account.status = "polling";
        return account;
      },
      checkBot: (id) => ({
        revision: api.getBot!(id).revision,
        checkedAt: new Date().toISOString(),
        results: [
          { checkId: "identity", scope: id, status: "ready", message: "Verified bot identity." },
          {
            checkId: "polling",
            scope: id,
            status:
              api.getBot!(id).diagnostic || (id === botId && manager.diagnostic)
                ? "blocked"
                : "ready",
            message:
              api.getBot!(id).diagnostic ||
              (id === botId && manager.diagnostic) ||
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
        register();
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
    },
  };
}
function tree(): Scenario {
  const scenario = managed("matched");
  const api = scenario.responses!;
  const { bots } = api.listBots!();
  const { accounts } = api.getBotManagement!();
  const [studio] = bots;
  const account = (number: number, username: string, status: BotAccount["status"]): BotAccount => ({
    ...studio,
    botId: fixtureId(number),
    identity: { ...studio.identity, id: String(number), usernames: [username] },
    status,
  });
  const team = account(33, "team_bot", "polling");
  const ops = account(34, "ops_bot", "error");
  ops.diagnostic = "Token synchronization failed. Check the manager and rotate the token.";
  const support = account(35, "support_bot", "connecting");
  const teamRole: BotManagement = {
    ...botManagement(team),
    managerMode: true,
    status: "ready",
    managedBy: { managerBotId: botId, reportedUserId: "55", userChanged: false },
  };
  const opsRole: BotManagement = {
    ...botManagement(ops),
    managedBy: { managerBotId: team.botId, reportedUserId: "76", userChanged: true },
  };
  bots.push(team, ops, support);
  accounts.push(teamRole, opsRole, botManagement(support));
  const connections = api.listConnections!(studio.connectedAgentIds[0]).connections;
  for (const bot of [team, ops, support]) {
    connections.push({ ...connections[0], botId: bot.botId, enabled: bot !== ops });
  }
  return scenario;
}

export const CollapsedBots = page({
  route,
  data: tree,
  async prepare() {
    const view = within(document.body);
    await view.findByText("Review registration");
    view.getByRole("button", { name: "Collapse @studio_bot" }).click();
    const status = view.getByRole("link", { name: "@studio_bot" }).closest("tr")!.cells[1];
    await within(status).findByText("2 need attention");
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
  async prepare() {
    await within(document.body).findByRole("button", { name: "Retry" });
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
  data: connectedAgentsScenario,
});
export const RetainedConnection = page({
  route: agentLink(fixtureId(13), botId),
  data: connectedAgentsScenario,
});
export const NoConnectedAgents = page({
  route: telegramBotLink(childId, "agents"),
  data: () => managed("unavailable"),
  async prepare() {
    await within(document.body).findByRole("link", { name: "Choose an agent" });
  },
});
export const ReadyManager = page({ route, data: () => managed("linked") });
export const ManagerError = page({ route: detail, data: () => managed("error") });
export const ManagementEnabled = page({ route: detail, data: () => managed("linked") });
export const ConnectionEnabled = page({
  route: agentRoute,
  data: () => managed("manual", "polling"),
});
export const ManagementDisabled = page({
  route: detail,
  data() {
    const scenario = managed("manual");
    scenario.responses!.getBotManagement!().accounts[0].revision++;
    return scenario;
  },
});
export const ConnectionDisabled = page({
  route: agentRoute,
  data() {
    const scenario = data();
    const agent = scenario.responses!.getAgent!(agentFixtures().agent.agentId);
    agent.available = false;
    agent.unavailableReason = "runtime_deleted";
    return scenario;
  },
});

function switchReview(
  operation: "setManagementMode" | "editConnection",
  outcome: "pending" | "failed",
) {
  return page({
    route: operation === "setManagementMode" ? detail : agentRoute,
    data() {
      const scenario = managed("manual");
      if (outcome === "pending") scenario.pending = operation;
      else {
        scenario.responses![operation] = () => {
          throw new Error("Save rejected");
        };
      }
      return scenario;
    },
    async prepare() {
      const view = within(document.body);
      (await view.findByRole("switch")).click();
      const confirm = await view.findByRole("button", { name: "Confirm" });
      await waitFor(() => {
        if (confirm.hasAttribute("disabled")) throw new Error("Waiting for review");
      });
      confirm.click();
      if (outcome === "failed") await view.findByText(/Could not confirm the change/);
      else
        await waitFor(() => {
          if (!view.getByRole("button", { name: "Cancel" }).hasAttribute("disabled"))
            throw new Error("Waiting for save");
        });
    },
  });
}
export const ManagementPending = switchReview("setManagementMode", "pending");
export const ManagementSaveFailed = switchReview("setManagementMode", "failed");
export const ConnectionPending = switchReview("editConnection", "pending");
export const ConnectionSaveFailed = switchReview("editConnection", "failed");

export const ChangedUser = page({ route: childDetail, data: () => managed("changed") });
export const UnavailableManager = page({ route: childDetail, data: () => managed("unavailable") });
export const ChangeToken = page({
  route: detail,
  data: () => managed("manual"),
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Change" })).click();
    await view.findByRole("dialog", { name: "Change token" });
  },
});
export const NestedManager = page({ route: telegramBotLink(fixtureId(33)), data: tree });
async function openRotation() {
  const view = within(document.body);
  (await view.findByRole("button", { name: "Rotate token" })).click();
  return within(await view.findByRole("dialog", { name: "Rotate token" }));
}
export const RotationConfirmation = page({
  route: childDetail,
  data: () => managed("linked"),
  async prepare() {
    await openRotation();
  },
});
export const RotationPending = page({
  route: childDetail,
  data: () => ({ ...managed("linked"), pending: "rotateManagedToken" }),
  async prepare() {
    const dialog = await openRotation();
    dialog.getByRole("button", { name: "Confirm" }).click();
    await dialog.findByText("Rotating…");
  },
});
export const UncertainRotation = page({
  route: childDetail,
  data: () => managed("uncertain"),
  async prepare() {
    const dialog = await openRotation();
    dialog.getByRole("button", { name: "Confirm" }).click();
    await within(document.body).findByText(/Rotation unconfirmed/);
  },
});
export const FailedSummary = page({
  route: childDetail,
  data() {
    const scenario = managed("linked");
    const read = scenario.responses!.getBotManagement!;
    let failed = false;
    scenario.responses!.getBotManagement = () => {
      if (!failed) {
        failed = true;
        throw Error("Management summary unavailable");
      }
      return read();
    };
    return scenario;
  },
});
export const AutomaticSynchronizationSuccess = page({
  route: childDetail,
  data: () => managed("synchronized"),
});
export const AutomaticSynchronizationFailure = page({
  route: childDetail,
  data: () => managed("failedSync"),
});
export const AgentChangedUser = page({ route: agentRoute, data: () => managed("changed") });
async function openCreation() {
  const view = within(document.body);
  (await openAddMenu()).getByRole("menuitem", { name: "Create managed bot" }).click();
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
