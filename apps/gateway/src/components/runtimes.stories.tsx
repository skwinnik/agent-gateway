import { within } from "@testing-library/dom";
import { daemonFixtures, runtimeFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { piRuntime } from "../catalog/providers";

export default { title: "Pages/Runtimes" };

async function prepare() {
  const view = within(document.body);
  (await view.findByRole("button", { name: /Build Mac|Staging/ })).click();
  await view.findByRole("heading", { name: "Daemon details", level: 1 });
}

export const Empty = page({ data: () => ({ daemons: [daemonFixtures().online] }), prepare });
function data() {
  return { daemons: [daemonFixtures().online], runtimes: runtimeFixtures() };
}
export const Populated = page({ data, prepare });
export const LongCommand = page({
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
});
export const Checking = page({
  data: () => ({ ...data(), pending: "runtimes.check" }),
  async prepare() {
    await prepare();
    const view = within(document.body);
    (await view.findByRole("button", { name: "Check local. Unknown" })).click();
    await view.findByText("Checking");
  },
});

export const Wizard = page({
  data: () => ({ daemons: [daemonFixtures().online] }),
  async prepare() {
    await prepare();
    const view = within(document.body);
    await view.findByText("No runtimes configured");
    view.getByRole("button", { name: "Add runtime" }).click();
    await view.findByRole("radio", { name: /studio/ });
  },
});
export const Unavailable = page({ data: () => ({ daemons: [daemonFixtures().offline] }), prepare });

export const PiOnly = {
  ...page({ data: () => ({ ...data(), runtimes: [piRuntime] }), prepare }),
  name: "Built-in Only",
};
export const PiAndExternal = {
  ...page({
    data: () => ({ ...data(), runtimes: [piRuntime, { runtimeId: "pi", command: "pi-acp" }] }),
    prepare,
  }),
  name: "Built-in and External",
};
