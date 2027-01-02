import { fireEvent, within } from "@testing-library/dom";
import { connectedAgent } from "../catalog/agents";
import { agentFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { integrationsLink } from "../navigation";

export default { title: "Pages/Agents/Integrations" };

const { agent } = agentFixtures();

function integrations(variant: "empty" | "connected" | "conflict", filtered = false) {
  return page({
    route: integrationsLink(agent.agentId),
    data: () => connectedAgent(variant),
    async prepare() {
      const view = within(document.body);
      await view.findByRole("button", { name: "Connect" });
      if (variant === "empty") await view.findByText("No MCP servers connected");
      else await view.findByText("Disabled", { selector: "dt" });
      if (!filtered) return;
      (await view.findByRole("button", { name: "Edit access" })).click();
      fireEvent.change(await view.findByRole("searchbox"), { target: { value: "issue" } });
      fireEvent.keyDown(await view.findByRole("button", { name: "Set access for 2 matching" }), {
        key: "Enter",
      });
      fireEvent.keyDown(await view.findByRole("menuitem", { name: "Ask" }), { key: "Enter" });
      if (variant === "conflict") {
        (await view.findByRole("button", { name: "Save" })).click();
        await view.findByRole("button", { name: "Reload" });
      }
    },
  });
}

export const Connected = { name: "MCP connected", ...integrations("connected") };

export const Empty = integrations("empty");

export const FilteredTools = { name: "Filtered MCP tools", ...integrations("connected", true) };

export const AccessConflict = { name: "Access conflict", ...integrations("conflict", true) };
