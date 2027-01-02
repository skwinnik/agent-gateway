import { within } from "@testing-library/dom";
import { daemonFixtures, runtimeFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { piRuntime } from "../catalog/providers";

export default { title: "Pages/Daemons/Runtimes" };

function data() {
  return { daemons: [daemonFixtures().online], runtimes: runtimeFixtures() };
}
async function prepare() {
  const view = within(document.body);
  (await view.findByRole("button", { name: /Build Mac|Staging/ })).click();
  await view.findByRole("heading", { name: "Daemon details", level: 1 });
}

export const Configured = page({ data, prepare });

export const Empty = page({ data: () => ({ daemons: [daemonFixtures().online] }), prepare });

export const BuiltInOnly = {
  name: "Built-in only",
  ...page({ data: () => ({ ...data(), runtimes: [piRuntime] }), prepare }),
};

export const BuiltInAndExternal = {
  name: "Built-in and external",
  ...page({
    data: () => ({ ...data(), runtimes: [piRuntime, { runtimeId: "pi", command: "pi-acp" }] }),
    prepare,
  }),
};

export const LongCommand = {
  name: "Long command",
  ...page({
    data: () => ({
      ...data(),
      runtimes: [
        piRuntime,
        {
          runtimeId: "integration-tests-on-release-branches",
          command: "/opt/agent-gateway/runtimes/integration-tests-on-release-branches/bin/adapter",
          source: {
            registryId: "integration-test-adapter",
            version: "2.4.0",
            distribution: "binary",
          },
          lastCheck: { status: "passed" },
        },
        ...runtimeFixtures(),
      ],
    }),
    prepare,
  }),
};

export const AddRuntime = {
  name: "Add runtime",
  ...page({
    data: () => ({ daemons: [daemonFixtures().online] }),
    async prepare() {
      await prepare();
      const view = within(document.body);
      await view.findByText("No runtimes configured");
      view.getByRole("button", { name: "Add runtime" }).click();
      await view.findByRole("radio", { name: /studio/ });
    },
  }),
};

export const Checking = page({
  data: () => ({ ...data(), pending: "runtimes.check" }),
  async prepare() {
    await prepare();
    const view = within(document.body);
    (await view.findByRole("button", { name: "Check local. Unknown" })).click();
    await view.findByText("Checking");
  },
});

export const Unavailable = page({ data: () => ({ daemons: [daemonFixtures().offline] }), prepare });
