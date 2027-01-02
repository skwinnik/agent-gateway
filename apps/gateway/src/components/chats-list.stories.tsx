import { within } from "@testing-library/dom";
import { chatFixture } from "../catalog/chat";
import { agentFixtures, fixtureId } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { chatLink } from "../navigation";

export default { title: "Pages/Chats/List" };

const empty = () => ({
  responses: {
    listAgents: () => ({ agents: [] }),
    listConversations: () => ({ conversations: [] }),
  },
});

export const Empty = page({ route: chatLink(), data: empty });

export const NewChat = {
  name: "New chat",
  ...page({
    route: chatLink(),
    data() {
      const { host, agent } = agentFixtures();
      const agents = [
        { ...agent, workspace: "scratch" },
        { ...agent, name: "Reviewer", agentId: fixtureId(11), workspace: "/srv/app" },
        {
          ...agent,
          name: "Writer",
          agentId: fixtureId(12),
          runtimeId: "builtin:pi",
          workspace: "scratch",
        },
        {
          ...agent,
          name: "Planner",
          agentId: fixtureId(13),
          runtimeId: "builtin:pi",
          workspace: "/srv/app",
        },
      ];
      return {
        daemons: [host],
        responses: {
          listAgents: () => ({ agents }),
          listConversations: () => ({ conversations: [] }),
        },
      };
    },
    async prepare() {
      const view = within(document.body);
      (await view.findByRole("button", { name: "New chat" })).click();
      await view.findByRole("combobox", { name: "Agent" });
    },
  }),
};

export const InitialFailure = {
  name: "Initial failure",
  ...page({
    route: chatLink(),
    backend: "Disconnected",
    data() {
      const chat = chatFixture("stopped");
      const { host, agent } = agentFixtures();
      return {
        daemons: [host],
        chat,
        responses: {
          listAgents: () => ({ agents: [agent] }),
          listConversations: () => ({ conversations: [chat.conversation] }),
          getConversation: () => chat.conversation,
        },
      };
    },
  }),
};
