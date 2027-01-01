import { within } from "@testing-library/dom";
import {
  chatFixture,
  conversationId,
  reviewRequest,
  telegramAuditFixture,
  type ChatSource,
} from "../catalog/chat";
import { fixtureId, agentFixtures } from "../catalog/fixtures";
import { page } from "../catalog/page";
import { chatLink } from "../navigation";

export default { title: "Pages/Chats" };

const empty = () => ({
  responses: {
    listAgents: () => ({ agents: [] }),
    listConversations: () => ({ conversations: [] }),
  },
});

export const Empty = page({ route: chatLink(), data: empty });
export const InitialFailure = page({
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
});

function thread(
  state: Parameters<typeof chatFixture>[0],
  source: ChatSource = "web",
  queued = false,
  delivery: "sent" | "pending" | "unknown" = "sent",
) {
  const telegram = source === "telegram";
  return page({
    route: chatLink(conversationId, telegram ? { status: "read-only" } : {}),
    data() {
      const { host, agent } = agentFixtures();
      const chat = chatFixture(state, source);
      if (queued)
        chat.queue = [
          {
            requestId: fixtureId(40),
            text: "Check the migration notes and summarize the changes for reviewers.",
          },
          { requestId: fixtureId(41), text: "Include the test results." },
        ];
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
          listAgents: () => ({
            agents: [{ ...agent, chatCount: 1, writableChatCount: telegram ? 0 : 1 }],
          }),
          listConversations: () => ({ conversations: [chat.conversation] }),
          getConversation: () => chat.conversation,
          ...(telegram && { telegramAudit: () => telegramAuditFixture(chat, delivery) }),
        },
      };
    },
    async prepare() {
      const view = within(document.body);
      await view.findByText(reviewRequest, { selector: "p" }, { timeout: 5000 });
      if (telegram)
        await view.findByText(
          "Telegram reply · sent" + (delivery === "sent" ? "" : ", " + delivery),
        );
    },
  });
}

export const History = thread("stopped");
export const TelegramReadOnly = thread("stopped", "telegram");
export const TelegramPendingEdit = thread("stopped", "telegram", false, "pending");
export const TelegramInterruptedEdit = thread("stopped", "telegram", false, "unknown");
export const StreamingReply = thread("running");
export const PermissionRequested = thread("awaiting_permission");
export const Queued = thread("running", "web", true);
export const FailedTurn = thread("failed");
