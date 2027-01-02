import { debugFixture, type DebugScenario } from "./debug";
import { fireEvent, within } from "@testing-library/dom";
import {
  chatFixture,
  conversationId,
  reviewRequest,
  telegramAuditFixture,
  type ChatSource,
} from "./chat";
import { fixtureId, agentFixtures } from "./fixtures";
import { page } from "./page";
import { chatLink } from "../navigation";

export function thread(
  state: Parameters<typeof chatFixture>[0],
  source: ChatSource = "web",
  {
    disconnected = false,
    review,
    debug,
    queued = false,
    runtimeId = "work",
    workspace = runtimeId === "builtin:pi" ? "scratch" : "/app",
    delivery = "sent",
  }: {
    disconnected?: boolean;
    review?: "pending" | "resolved" | "expired" | "refused";
    debug?: DebugScenario | "menu";
    queued?: boolean;
    runtimeId?: string;
    workspace?: string;
    delivery?: Parameters<typeof telegramAuditFixture>[1];
  } = {},
) {
  const telegram = source === "telegram";
  return page({
    backend: disconnected ? "Disconnected" : "Connected",
    route: chatLink(conversationId, telegram ? { status: "read-only" } : {}),
    data() {
      const { host, agent } = agentFixtures();
      const chat = chatFixture(state, source);
      chat.conversation.snapshot.runtimeId = runtimeId;
      chat.conversation.snapshot.workspace = workspace;
      if (review) {
        const turn = chat.turns[0],
          pending = review === "pending";
        turn.tools = [
          {
            toolCallId: "gateway-mcp:issue",
            position: 1,
            title: pending || review === "resolved" ? "MCP" : "MCP request declined or expired",
            status: pending ? "in_progress" : review === "resolved" ? "completed" : "failed",
            kind: "other",
          },
        ];
        chat.conversation.messages.at(-1)!.text = {
          pending: "I can open a follow-up issue for the deployment checks.",
          refused: "The issue was not created because the request was declined.",
          expired: "The review expired before I could open the issue.",
          resolved: "I opened issue #384 for the deployment checks.",
        }[review];
        if (pending)
          turn.permissions = [
            {
              origin: "mcp",
              server: "Team Tasks",
              remoteTool: "create_issue",
              arguments: JSON.stringify({
                project: "Operations",
                title: "Verify staging rollback before deployment",
                labels: ["release", "testing"],
              }),
              permissionId: fixtureId(25),
              expiresAt: Date.now() + 900000,
              tool: { toolCallId: "gateway-mcp:issue", title: "Team Tasks / create_issue" },
              options: [
                { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
                { optionId: "reject_once", kind: "reject_once", name: "Reject once" },
              ],
            },
          ];
      }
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
        debug: debug && debug !== "menu" ? debugFixture(debug) : undefined,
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
            agents: [
              { ...agent, runtimeId, workspace, chatCount: 1, writableChatCount: telegram ? 0 : 1 },
            ],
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
      if (debug) {
        const conversation = within(view.getByLabelText("Conversation"));
        fireEvent.keyDown(conversation.getByRole("button", { name: "Chat actions" }), {
          key: "Enter",
        });
        const action = await view.findByRole("menuitem", { name: "Debug" });
        if (debug === "menu") return;
        action.click();
        await view.findByLabelText("Runtime debug");
      }
      if (telegram && state !== "awaiting_context") await view.findByText(delivery);
    },
  });
}
