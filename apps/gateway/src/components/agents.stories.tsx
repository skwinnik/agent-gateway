import { within } from "@testing-library/dom";
import { agentFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";
import type { Scenario } from "../catalog/session";
import { agentLink } from "../navigation";

export default { title: "Pages/Agents" };

function data(empty = false): Scenario {
  const { host, agent, other } = agentFixtures();
  const agents = empty ? [] : [agent, other];
  return {
    daemons: [host],
    runtimes: [{ runtimeId: "work", command: "agent --acp" }],
    responses: {
      listAgents: () => ({ agents }),
      getAgent(id) {
        const match = agents.find((a) => a.agentId === id);
        if (!match) throw new Error("Missing agent");
        return match;
      },
      listBots: () => ({ bots: [] }),
      listConnections: () => ({ connections: [] }),
      listConversations: () => ({ conversations: [] }),
    },
  };
}

const { agent, other } = agentFixtures();
const route = "#/agents";
export const Empty = page({ route, data: () => data(true) });
export const Populated = page({ route, data });
export const Create = page({
  route,
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Add agent" })).click();
    await view.findByLabelText("Agent name");
  },
});
export const Details = page({ route: agentLink(agent.agentId), data });
export const Configuration = page({ route: agentLink(agent.agentId) + "?tab=config", data });
export const UnavailableBinding = page({ route: agentLink(other.agentId) + "?tab=config", data });
