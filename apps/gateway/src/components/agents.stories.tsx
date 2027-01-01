import { within } from "@testing-library/dom";
import { agentFixtures, daemonFixtures, fixtureId } from "../catalog/fixtures";
import { chatFixture } from "../catalog/chat";
import { page } from "../catalog/page";
import type { Scenario } from "../catalog/session";
import { agentLink } from "../navigation";

export default { title: "Pages/Agents" };

function data(state?: "empty" | "deleted-daemon"): Scenario {
  const { host, agent, other } = agentFixtures();
  const { offline } = daemonFixtures();
  const empty = state === "empty";
  if (state === "deleted-daemon") {
    other.daemonId = fixtureId(4);
    other.unavailableReason = "daemon_deleted";
  }
  const chat = chatFixture("stopped");
  const agents = empty
    ? []
    : [
        {
          ...agent,
          workspace:
            "/srv/workspaces/development/gateway/integration-tests/automation/long-running-release-verification",
          chatCount: 1,
          writableChatCount: 1,
        },
        other,
        { ...agent, name: "Reviewer", agentId: fixtureId(12), daemonId: offline.daemonId },
      ];
  return {
    daemons: [host, offline],
    chat,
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
      listConversations: () => ({ conversations: empty ? [] : [chat.conversation] }),
      getConversation: () => chat.conversation,
    },
  };
}

const { agent, other } = agentFixtures();
const route = "#/agents";
export const Empty = page({ route, data: () => data("empty") });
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
export const DeletedDaemon = page({
  route: agentLink(other.agentId) + "?tab=config",
  data: () => data("deleted-daemon"),
});
export const OfflineDaemon = page({ route: agentLink(fixtureId(12)) + "?tab=config", data });

export const RepairBinding = page({
  route: agentLink(other.agentId) + "?tab=config",
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Edit" })).click();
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
