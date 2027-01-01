import { within } from "@testing-library/dom";
import { agentFixtures, daemonFixtures, fixtureId } from "../catalog/fixtures";
import { page } from "../catalog/page";
import type { Scenario } from "../catalog/session";
import { agentLink } from "../navigation";

export default { title: "Pages/Agents" };

function data(empty = false): Scenario {
  const { host, agent, other } = agentFixtures();
  const { offline } = daemonFixtures();
  const agents = empty
    ? []
    : [
        agent,
        other,
        { ...agent, name: "Reviewer", agentId: fixtureId(12), daemonId: offline.daemonId },
      ];
  return {
    daemons: [host, offline],
    runtimes: [{ runtimeId: "work", command: "agent --acp" }],
    responses: {
      listAgents: () => ({ agents }),
      getAgent(id) {
        const match = agents.find((a) => a.agentId === id);
        if (!match) throw new Error("Missing agent");
        return match;
      },
      listBots: () => ({ bots: [] }),
      getBotManagement: () => ({ accounts: [] }),
      listConnections: () => ({ connections: [] }),
      listConversations: () => ({ conversations: [] }),
    },
  };
}

const { agent, other } = agentFixtures();
const route = "#/agents";
export const Empty = page({ route, data: () => data(true) });
export const Populated = page({ route, data });
export const InitialFailure = page({ route, data, backend: "Disconnected" });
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

export const RepairBinding = page({
  route: agentLink(other.agentId) + "?tab=config",
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Repair environment" })).click();
    (await view.findByRole("button", { name: "Rebind" })).click();
    await view.findByRole("combobox", { name: "Runtime" });
  },
});
export const DeleteConfirmation = page({
  route,
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findAllByRole("button", { name: "Delete agent" }))[0].click();
    await view.findByRole("dialog");
  },
});
