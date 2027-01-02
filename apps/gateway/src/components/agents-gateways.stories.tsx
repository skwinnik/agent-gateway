import { fireEvent, waitFor, within } from "@testing-library/dom";
import { agentScenario, connectedAgent } from "../catalog/agents";
import { agentFixtures, fixtureId } from "../catalog/fixtures";
import { mcpResponses } from "../catalog/mcp";
import { page } from "../catalog/page";
import {
  assignmentScenario,
  type AssignmentExample,
  botId,
  connectedAgentsScenario,
  telegramScenario,
} from "../catalog/telegram";
import { managed, switchReview, tree } from "../catalog/telegram-management";
import { agentLink } from "../navigation";

export default { title: "Pages/Agents/Gateways" };

const { agent } = agentFixtures();
const agentRoute = agentLink(agent.agentId);
const connectionRoute = agentLink(agent.agentId, botId);

function assignmentReview(example: AssignmentExample) {
  return page({
    route: connectionRoute,
    data: () => assignmentScenario(example),
    async prepare() {
      const view = within(document.body);
      async function choose(label: string, option: string) {
        const picker = await view.findByRole("combobox", { name: label });
        await waitFor(() => {
          if (picker.hasAttribute("disabled")) throw Error("Loading choices");
        });
        fireEvent.keyDown(picker, { key: "ArrowDown" });
        const list = within(await view.findByRole("listbox"));
        fireEvent.click(await list.findByRole("option", { name: option }));
      }
      if (example === "mixed" || example === "release") {
        (await view.findByRole("button", { name: "Remove topic" })).click();
      }
      if (example === "group" || example === "topic") {
        await choose("Choose group", "Engineering");
        if (example === "group") {
          await choose("Topic scope", "All topics");
          await choose("Allowed users", "Everyone");
        } else await choose("Choose topic", "Deployments");
      } else if (example !== "release") await choose("Private users", "Pavel");
      (
        await view.findByRole("button", {
          name: example === "release" ? "Review release" : "Review move",
        })
      ).click();
      await view.findByRole("dialog");
    },
  });
}

async function review() {
  const view = within(document.body);
  (await view.findByRole("button", { name: /Review request/ })).click();
  await view.findByText(/Requested @/);
}

export const Connected = page({ route: agentRoute, data: () => connectedAgent("connected") });

export const Empty = page({ route: agentRoute, data: agentScenario });

export const MultipleBots = {
  name: "Multiple Telegram bots",
  ...page({
    route: agentRoute,
    data: () => {
      const scenario = tree();
      return { ...scenario, responses: { ...scenario.responses, ...mcpResponses() } };
    },
  }),
};

export const TelegramConnectionSettings = {
  name: "Telegram connection settings",
  ...page({ route: connectionRoute, data: () => connectedAgent("connected") }),
};

export const ConnectionEnabled = {
  name: "Connection enabled",
  ...page({
    route: agentRoute,
    data: () => managed("manual", "polling"),
  }),
};

export const ConnectionDisabled = {
  name: "Connection disabled",
  ...page({
    route: agentRoute,
    data() {
      const scenario = telegramScenario();
      const agent = scenario.responses!.getAgent!(agentFixtures().agent.agentId);
      agent.available = false;
      agent.unavailableReason = "runtime_deleted";
      return scenario;
    },
  }),
};

export const ChangedUser = {
  name: "Telegram user changed",
  ...page({ route: agentRoute, data: () => managed("changed") }),
};

export const BotRegistration = {
  name: "Review bot registration",
  ...page({
    route: agentRoute,
    data: () => managed("matched"),
    async prepare() {
      const view = within(document.body);
      fireEvent.keyDown(await view.findByRole("button", { name: "Connect" }), { key: "Enter" });
      (await view.findByRole("menuitem", { name: "Telegram bot" })).click();
      await review();
    },
  }),
};

export const ReviewPrivateMove = { name: "Review private move", ...assignmentReview("private") };

export const ReviewGroupMove = { name: "Review group move", ...assignmentReview("group") };

export const ReviewTopicMove = { name: "Review topic move", ...assignmentReview("topic") };

export const InactiveOwner = { name: "Move from inactive owner", ...assignmentReview("inactive") };

export const MixedRelease = { name: "Review move and release", ...assignmentReview("mixed") };

export const NoSuccessor = {
  name: "Review release without successor",
  ...assignmentReview("release"),
};

export const RetainedConnection = {
  name: "Deleted agent with retained connection",
  ...page({
    route: agentLink(fixtureId(13), botId),
    data: connectedAgentsScenario,
  }),
};

export const ConnectionPending = {
  name: "Saving connection",
  ...switchReview("editConnection", "pending"),
};

export const ConnectionSaveFailed = {
  name: "Connection save failed",
  ...switchReview("editConnection", "failed"),
};
