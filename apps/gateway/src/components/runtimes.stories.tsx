import { within } from "@testing-library/dom";
import { daemonFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";

export default { title: "Pages/Runtimes" };

async function prepare() {
  const view = within(document.body);
  (await view.findByRole("button", { name: "Runtimes" })).click();
  await view.findByRole("heading", { name: "Runtimes" });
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
