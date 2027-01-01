import { within } from "@testing-library/dom";
import { agentFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { agentLink } from "../navigation";
import { botId, telegramScenario as data } from "../catalog/telegram";

const route = "#/gateways/telegram";
const directory = route + "/users-groups";
export default { title: "Pages/Telegram" };

export const Empty = page({
  route,
  data: () => ({
    responses: { listBots: () => ({ bots: [] }), listAgents: () => ({ agents: [] }) },
  }),
});
export const Bots = page({ route, data });
export const BotDetails = page({
  route: route + "/" + botId,
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Check readiness" })).click();
    await view.findByText(/Polling starts/);
  },
});
export const AddBot = page({
  route,
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Add bot" })).click();
    await view.findByLabelText("Bot token");
  },
});
export const AgentIntegrations = page({ route: agentLink(agentFixtures().agent.agentId), data });
export const ConnectionSettings = page({
  route: agentLink(agentFixtures().agent.agentId, botId),
  data,
});
export const UsersAndGroups = { ...page({ route: directory, data }), name: "Users & Groups" };
export const FailedRead = page({ route: directory, data: () => data(true) });
