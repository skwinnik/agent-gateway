import { within } from "@testing-library/dom";
import { agentScenario as data } from "../catalog/agents";
import { page } from "../catalog/page";

export default { title: "Pages/Agents/List" };

const route = "#/agents";

export const Populated = page({ route, data });

export const Empty = page({ route, data: () => data("empty") });

export const DeleteConfirmation = {
  name: "Delete confirmation",
  ...page({
    route,
    data,
    async prepare() {
      const view = within(document.body);
      (await view.findAllByRole("button", { name: "Delete agent" }))[0].click();
      await view.findByRole("dialog");
    },
  }),
};

export const InitialFailure = {
  name: "Initial failure",
  ...page({ route, data, backend: "Disconnected" }),
};
