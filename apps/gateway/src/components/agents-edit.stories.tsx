import { within } from "@testing-library/dom";
import { agentScenario as data, configure } from "../catalog/agents";
import { agentFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { agentLink } from "../navigation";

export default { title: "Pages/Agents/Edit agent" };

const { other } = agentFixtures();

export const BuiltIn = { name: "Built-in", ...configure("pi") };

export const BuiltInHostPath = {
  name: "Built-in with host path",
  ...configure("pi", true, undefined, "/srv/app"),
};

export const NoKey = { name: "No key", ...configure("no-key") };

export const UnlistedModel = { name: "Unlisted model", ...configure("unlisted") };

export const AppendOnly = { name: "Append only", ...configure("external", true, ["append"]) };

export const BothModes = {
  name: "Append and replace",
  ...configure("external", true, ["append", "replace"]),
};

export const ContextDelivery = { name: "Context delivery", ...configure("external", true, []) };

export const UnknownSupport = { name: "Unknown instruction support", ...configure("external") };

export const Rebind = page({
  route: agentLink(other.agentId) + "?tab=config",
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Edit" })).click();
    (await view.findByRole("button", { name: "Rebind" })).click();
    await view.findByRole("combobox", { name: "Runtime" });
  },
});

export const MissingProvider = { name: "Missing provider", ...configure("missing") };
