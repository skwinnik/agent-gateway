import { agentsTab, serverScenario as data } from "../catalog/mcp-servers";
import { page } from "../catalog/page";

export default { title: "Pages/MCP/Agents" };

export const Connected = page({ route: agentsTab, data });

export const Empty = page({ route: agentsTab, data: () => data("no-agents") });

export const Loading = page({
  route: agentsTab,
  data: () => ({ ...data(), pending: "listAgents" }),
});

export const LoadFailed = {
  name: "Load failed",
  ...page({ route: agentsTab, data: () => data("agents-retry") }),
};
