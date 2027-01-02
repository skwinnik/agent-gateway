import { within } from "@testing-library/dom";
import { daemonFixtures, runtimeFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";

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
export const Checking = page({
  data: () => ({ ...data(), pending: "runtimes.check" }),
  async prepare() {
    await prepare();
    const view = within(document.body);
    (await view.findByRole("button", { name: "Check local · Unknown" })).click();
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

import { piRuntime } from "../catalog/providers";
export const PiOnly = page({ data: () => ({ ...data(), runtimes: [piRuntime] }), prepare });
export const PiAndExternal = page({
  data: () => ({ ...data(), runtimes: [piRuntime, { runtimeId: "pi", command: "pi-acp" }] }),
  prepare,
});
