import { waitFor, within } from "@testing-library/dom";
import { ManagementError } from "../client-errors";
import { agentLink, telegramBotLink } from "../navigation";
import type { BotAccount, BotManagement, ManagedRequest } from "../resources";
import { defaults } from "../telegram/policy";
import { agentFixtures, fixtureId } from "./fixtures";
import { page } from "./page";
import type { Scenario } from "./session";
import { botId, botManagement, telegramScenario } from "./telegram";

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
export const childId = fixtureId(31);
const requestId = fixtureId(32);
export function managed(state: State, status: BotAccount["status"] = "idle"): Scenario {
  const scenario = telegramScenario(),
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

export function tree(): Scenario {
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

export function switchReview(
  operation: "setManagementMode" | "editConnection",
  outcome: "pending" | "failed",
) {
  return page({
    route:
      operation === "setManagementMode"
        ? telegramBotLink(botId)
        : agentLink(agentFixtures().agent.agentId),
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
