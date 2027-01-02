import { within } from "@testing-library/dom";
import { serverScenario as data, details, form } from "../catalog/mcp-servers";
import { page } from "../catalog/page";

export default { title: "Pages/MCP/Configure" };

export const Details = page({ route: details, data });

export const Unchecked = page({ route: details, data: () => data("unloaded") });

export const NoTools = { name: "No tools", ...page({ route: details, data: () => data("zero") }) };

export const BearerToken = { name: "Edit bearer token", ...form("Edit") };

export const CustomHeaders = { name: "Edit custom headers", ...form("Edit", "custom") };

export const DeleteWithAgents = { name: "Delete with connected agents", ...form("Delete server") };

export const CheckFailed = {
  name: "Check failed",
  ...page({ route: details, data: () => data("failed") }),
};

export const RefreshFailed = {
  name: "Refresh failed with retained tools",
  ...page({ route: details, data: () => data("stale") }),
};

export const Disconnected = page({
  route: details,
  data,
  backend: "Disconnected",
  async prepare() {
    await within(document.body).findByText("create_task");
  },
});
