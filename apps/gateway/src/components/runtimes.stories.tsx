import { within } from "@testing-library/dom";
import { daemonFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";

export default { title: "Pages/Runtimes" };

async function prepare() {
  const view = within(document.body);
  (await view.findByRole("button", { name: "Runtimes" })).click();
  await view.findByRole("heading", { name: /runtimes$/, level: 1 });
}

export const Empty = page({ data: () => ({ daemons: [daemonFixtures().online] }), prepare });
export const Populated = page({
  data: () => ({
    daemons: [daemonFixtures().online],
    runtimes: [
      { runtimeId: "work", command: "agent --acp", lastCheck: { status: "passed" } },
      {
        runtimeId: "review",
        command: "review-agent",
        lastCheck: { status: "failed", code: "protocol_error" },
      },
      { runtimeId: "local", command: "local-agent" },
    ],
  }),
  prepare,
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
