import { agentScenario as data, configure } from "../catalog/agents";
import { agentFixtures, fixtureId } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { agentLink } from "../navigation";

export default { title: "Pages/Agents/Configuration" };

const { agent, other } = agentFixtures();

export const External = {
  name: "External with host path",
  ...page({ route: agentLink(agent.agentId) + "?tab=config", data }),
};

export const BuiltIn = { name: "Built-in", ...configure("pi", false) };

export const LongModelId = { name: "Long model ID", ...configure("long", false) };

export const ExternalNoWorkspace = {
  name: "External without workspace",
  ...configure("external", false, undefined, "scratch"),
};

export const PendingDaemon = {
  name: "Pending daemon",
  ...page({
    route: agentLink(agent.agentId) + "?tab=config",
    data: () => ({ ...data(), daemons: [{ ...agentFixtures().host, state: "pending" }] }),
  }),
};

export const OfflineDaemon = {
  name: "Offline daemon",
  ...page({ route: agentLink(fixtureId(12)) + "?tab=config", data }),
};

export const UnknownDaemon = {
  name: "Unknown daemon",
  ...page({
    route: agentLink(agent.agentId) + "?tab=config",
    data: () => ({ ...data(), daemons: [] }),
  }),
};

export const DeletedDaemon = {
  name: "Deleted daemon",
  ...page({
    route: agentLink(other.agentId) + "?tab=config",
    data: () => data("deleted-daemon"),
  }),
};

export const UnavailableBinding = {
  name: "Unavailable binding",
  ...page({ route: agentLink(other.agentId) + "?tab=config", data }),
};
