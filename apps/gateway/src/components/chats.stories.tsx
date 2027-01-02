import { debugFixture, type DebugScenario } from "../catalog/debug";
import { fireEvent, within } from "@testing-library/dom";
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
  {
    disconnected = false,
    review,
    repeated = false,
    debug,
    queued = false,
    runtimeId = "work",
    workspace = runtimeId === "builtin:pi" ? "scratch" : "/app",
    delivery = "sent",
  }: {
    disconnected?: boolean;
    review?: "pending" | "resolved" | "expired" | "refused";
    repeated?: boolean;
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
      const turn = chat.turns[0];
      const issue = {
        toolCallId: "gateway-mcp:issue",
        position: 1,
        title: "MCP",
        kind: "other",
        mcp: { server: "Team Tasks", remoteTool: "create_issue" },
      } as const;
      if (review) {
        const pending = review === "pending";
        turn.tools = [
          {
            ...issue,
            title: pending || review === "resolved" ? "MCP" : "MCP request declined or expired",
            status: pending ? "pending" : review === "resolved" ? "completed" : "failed",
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
              ...issue.mcp,
              arguments: JSON.stringify({
                project: "Operations",
                title: "Verify staging rollback before deployment",
                labels: ["release", "testing"],
              }),
              permissionId: fixtureId(25),
              expiresAt: Date.now() + 900000,
              tool: { toolCallId: fixtureId(25), title: "Team Tasks / create_issue" },
              options: [
                { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
                { optionId: "reject_once", kind: "reject_once", name: "Reject once" },
              ],
            },
          ];
      }
      if (repeated) {
        const mcp = {
          server: "Engineering · Production-Deployment-Verification-and-Release-Automation",
          remoteTool:
            "deployment_checks.lookup_latest_integration_test_results_for_release_candidate",
        };
        turn.tools = [
          { ...issue, toolCallId: "gateway-mcp:check-one", mcp, status: "completed" },
          { ...issue, toolCallId: "gateway-mcp:check-two", mcp, status: "failed" },
        ];
        chat.conversation.messages.at(-1)!.text =
          "The staging tests passed. I couldn't retrieve the production results.";
      }
      if (state === "outcome_unknown")
        turn.tools = [{ ...issue, title: "MCP outcome unknown", status: "failed" }];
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

export const NewChat = page({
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
});
export const History = thread("stopped");
export const ExternalNone = thread("stopped", "web", { workspace: "scratch" });
export const PiHostPath = {
  ...thread("stopped", "web", {
    runtimeId: "builtin:pi",
    workspace:
      "/srv/workspaces/development/gateway/integration-tests/automation/long-running-release-verification",
  }),
  name: "Built-in Host Path",
};
export const TelegramReadOnly = thread("stopped", "telegram");
export const TelegramPendingEdit = thread("stopped", "telegram", { delivery: "pending" });
export const TelegramInterruptedEdit = thread("stopped", "telegram", { delivery: "unknown" });
export const StreamingReply = thread("running");
export const PermissionRequested = thread("awaiting_permission");
export const McpPending = thread("awaiting_permission", "web", {
  runtimeId: "builtin:pi",
  review: "pending",
});
export const McpDisconnected = thread("awaiting_permission", "web", {
  review: "pending",
  disconnected: true,
});
export const McpTelegram = thread("awaiting_permission", "telegram", { review: "pending" });
export const McpRefused = thread("stopped", "web", { review: "refused" });
export const McpExpired = thread("stopped", "web", { review: "expired" });
export const McpResolved = thread("stopped", "web", {
  review: "resolved",
  runtimeId: "builtin:pi",
});
export const McpTwoCalls = thread("stopped", "web", { repeated: true });
export const McpUnknown = thread("outcome_unknown");
export const Queued = thread("running", "web", { queued: true });
export const FailedTurn = thread("failed");

export const PiAuthentication = {
  ...thread("failed", "web", { runtimeId: "builtin:pi" }),
  name: "Built-in Authentication",
};
export const ExternalPiAuthentication = thread("failed", "web", { runtimeId: "pi" });
export const WebFreshSession = thread("awaiting_context", "web", { runtimeId: "builtin:pi" });
export const TelegramFreshSession = thread("awaiting_context", "telegram", { runtimeId: "pi" });

export const DebugClosed = thread("stopped", "web", { runtimeId: "builtin:pi" });
export const DebugMenu = thread("stopped", "web", { runtimeId: "builtin:pi", debug: "menu" });
export const DebugWaiting = thread("stopped", "web", { runtimeId: "builtin:pi", debug: "waiting" });
export const DebugPi = thread("stopped", "web", { runtimeId: "builtin:pi", debug: "pi" });
export const DebugOverride = thread("stopped", "web", {
  runtimeId: "builtin:pi",
  debug: "override",
});
export const DebugExternal = thread("awaiting_permission", "web", { debug: "external" });
export const DebugTelegram = thread("awaiting_permission", "telegram", { debug: "telegram" });
export const DebugPartial = thread("running", "web", { runtimeId: "builtin:pi", debug: "partial" });
export const DebugInterrupted = thread("running", "web", {
  runtimeId: "builtin:pi",
  debug: "interrupted",
});
export const DebugUnavailable = thread("stopped", "web", { debug: "unavailable" });
export const DebugReconnected = thread("running", "web", {
  runtimeId: "builtin:pi",
  debug: "reconnected",
});
