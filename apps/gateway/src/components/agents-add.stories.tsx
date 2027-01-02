import { fireEvent, waitFor, within } from "@testing-library/dom";
import { agentScenario as data } from "../catalog/agents";
import { page } from "../catalog/page";
import { catalog, piRuntime, type ModelState } from "../catalog/providers";

export default { title: "Pages/Agents/Add agent" };

const route = "#/agents";

function create(pi: boolean, state: ModelState = "populated") {
  return page({
    route,
    data() {
      const scenario = data();
      return {
        ...scenario,
        runtimes: [piRuntime, { runtimeId: "pi", command: "external" }],
        pending: state === "loading" ? "listProviderModels" : undefined,
        responses: { ...scenario.responses, ...catalog(false, state) },
      };
    },
    async prepare() {
      const view = within(document.body);
      (await view.findByRole("button", { name: "Add agent" })).click();
      async function choose(name: string, label: string, option = label) {
        const trigger = await waitFor(() => {
          const button = view.getByRole("combobox", { name });
          if (button.hasAttribute("disabled")) throw Error("Loading");
          return button;
        });
        fireEvent.keyDown(trigger, { key: "ArrowDown" });
        fireEvent.keyDown(await view.findByRole("option", { name: option }), { key: "Enter" });
        await waitFor(() => {
          if (trigger.textContent !== label) throw Error(`Waiting for ${name} selection`);
        });
      }
      await choose("Daemon", "Build Mac", "Build Mac online");
      await choose("Runtime", pi ? "Built-in" : "pi");
      if (pi) {
        await choose("Provider", state === "no-key" ? "Local" : "Studio");
        if (state !== "no-key") await choose("Key", "Work");
        await view.findByRole("combobox", { name: "Model" });
        if (state === "manual") {
          (await view.findByText("Enter ID manually")).click();
          fireEvent.change(await view.findByLabelText("Model ID"), {
            target: { value: "custom-id" },
          });
        }
      }
      await view.findByRole("combobox", { name: "Workspace" });
    },
  });
}

export const Untouched = page({
  route,
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Add agent" })).click();
    await view.findByLabelText("Agent name");
  },
});

export const BuiltIn = { name: "Built-in", ...create(true) };

export const External = create(false);

export const ManualModelId = { name: "Manual model ID", ...create(true, "manual") };

export const ProviderWithoutKey = { name: "Provider without a key", ...create(true, "no-key") };

export const EmptyModelList = { name: "Empty model list", ...create(true, "empty") };

export const ModelListLoading = { name: "Model list loading", ...create(true, "loading") };

export const ModelListUnsupported = {
  name: "Model list unsupported",
  ...create(true, "unsupported"),
};

export const ModelListFailed = { name: "Model list failed", ...create(true, "failed") };
