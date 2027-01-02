import { within } from "@testing-library/dom";
import { page } from "../catalog/page";
import { managed, tree } from "../catalog/telegram-management";
import { links } from "../navigation";

export default { title: "Pages/Telegram/Bots" };

const route = links.telegram.href;

export const Populated = page({ route, data: tree });

export const Empty = page({
  route,
  data: () => ({
    responses: {
      listBots: () => ({ bots: [] }),
      listAgents: () => ({ agents: [] }),
      getBotManagement: () => ({ accounts: [] }),
    },
  }),
});

export const ManualOnly = {
  name: "Manual bots only",
  ...page({ route, data: () => managed("manual") }),
};

export const ReadyManager = {
  name: "Ready manager",
  ...page({ route, data: () => managed("linked") }),
};

export const Collapsed = {
  name: "Collapsed bot tree",
  ...page({
    route,
    data: tree,
    async prepare() {
      const view = within(document.body);
      await view.findByText("Review registration");
      view.getByRole("button", { name: "Collapse @studio_bot" }).click();
      const status = view.getByRole("link", { name: "@studio_bot" }).closest("tr")!.cells[1];
      await within(status).findByText("2 need attention");
    },
  }),
};
