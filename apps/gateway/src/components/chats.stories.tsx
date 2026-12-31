import { within } from "@testing-library/dom";
import { chatFixture, conversationId, reviewRequest } from "../catalog/chat";
import { agentFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { chatLink } from "../navigation";

export default { title: "Pages/Chats" };

export const Empty = page({
  route: chatLink(),
  data: () => ({
    responses: {
      listAgents: () => ({ agents: [] }),
      listConversations: () => ({ conversations: [] }),
    },
  }),
});

function thread(state: Parameters<typeof chatFixture>[0]) {
  return page({
    route: chatLink(conversationId),
    data() {
      const { host, agent } = agentFixtures();
      const chat = chatFixture(state);
      return {
        daemons: [host],
        chat,
        replyChunks:
          state === "running"
            ? [
                " The new",
                " checks",
                " look good.",
                " I am",
                " running",
                " the integration",
                " tests now.",
              ]
            : [],
        responses: {
          listAgents: () => ({ agents: [{ ...agent, chatCount: 1, writableChatCount: 1 }] }),
          listConversations: () => ({ conversations: [chat.conversation] }),
          getConversation: () => chat.conversation,
        },
      };
    },
    async prepare() {
      await within(document.body).findByText(reviewRequest, { selector: "p" }, { timeout: 5000 });
    },
  });
}

export const History = thread("stopped");
export const StreamingReply = thread("running");
export const PermissionRequested = thread("awaiting_permission");
export const FailedTurn = thread("failed");
