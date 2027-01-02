import { fireEvent, within, waitFor } from "@testing-library/dom";
import { mcpResponses } from "./catalog/mcp";
import { links } from "./navigation";
import { page } from "./catalog/page";
import { telegramScenario } from "./catalog/telegram";
import { daemonFixtures } from "./catalog/fixtures";
import { catalog } from "./catalog/providers";

export default { title: "Pages/Navigation" };

function data() {
  const { online, pending, offline } = daemonFixtures();
  const scenario = telegramScenario();
  return {
    ...scenario,
    responses: { ...scenario.responses, ...mcpResponses() },
    daemons: [online, pending, offline],
  };
}

async function collapse() {
  const view = within(document.body);
  const toggle = await view.findByRole("button", { name: "Toggle sidebar" });
  if (window.innerWidth < 768) return;
  if (toggle.getAttribute("aria-expanded") === "true") toggle.click();
  await view.findByRole("button", { name: "Telegram" });
}

export const ExpandedSidebar = {
  name: "Expanded sidebar with Providers selected",
  ...page({
    route: "#/providers",
    data: () => ({ ...data(), responses: catalog() }),
  }),
};

export const CollapsedRail = { name: "Collapsed rail", ...page({ data, prepare: collapse }) };

export const McpRail = {
  name: "MCP selected in rail",
  ...page({ route: links.mcp.href, data, prepare: collapse }),
};

export const TelegramMenu = {
  name: "Telegram menu",
  ...page({
    data,
    async prepare() {
      await collapse();
      if (window.innerWidth < 768) return;
      const view = within(document.body);
      fireEvent.keyDown(view.getByRole("button", { name: "Telegram" }), { key: "ArrowDown" });
      await view.findByRole("menuitem", { name: "Users & Groups" });
    },
  }),
};

export const MobileDrawer = {
  name: "Mobile drawer",
  ...page({
    data,
    async prepare() {
      if (window.innerWidth >= 768) return;
      const view = within(document.body);
      const toggle = await view.findByRole("button", { name: "Toggle sidebar" });
      await waitFor(() => {
        if (toggle.getAttribute("aria-expanded") !== "false")
          throw new Error("Waiting for mobile layout");
      });
      toggle.click();
      await view.findByRole("dialog", { name: "Navigation" });
    },
  }),
  globals: { viewport: { value: "mobile", isRotated: false } },
};

export const ReconnectingRail = {
  name: "Reconnecting rail",
  ...page({ data, backend: "Disconnected", prepare: collapse }),
};
