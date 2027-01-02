import type { Audit, Message, Snapshot, Turn } from "../resources";
import { agentFixtures, fixtureId } from "./fixtures";

export const conversationId = fixtureId(20);
export const reviewRequest = "Review the changes to the deployment script and check the tests.";
export type ChatSource = "web" | "telegram";

export function chatFixture(
  state:
    | "stopped"
    | "running"
    | "awaiting_context"
    | "awaiting_permission"
    | "failed"
    | "outcome_unknown",
  source: ChatSource = "web",
): Snapshot {
  const { host, agent } = agentFixtures();
  const createdAt = "2026-03-10T09:30:00Z";
  const updatedAt = "2026-03-10T09:30:18Z";
  const messages: Message[] = [
    {
      messageId: fixtureId(21),
      role: "user",
      text: reviewRequest,
      simulated: false,
      createdAt,
    },
  ];
  if (state !== "failed" && state !== "awaiting_context" && state !== "outcome_unknown") {
    if (source === "telegram" && state === "stopped")
      messages.push({
        messageId: fixtureId(26),
        role: "assistant",
        text: "I'll check the script and run the tests.",
        simulated: false,
        createdAt,
      });
    const reply = {
      stopped:
        "All 12 tests passed. The script now checks the target before publishing.\n\n- Added a dry run\n- Removed the duplicate upload",
      running: "I checked the deployment script.",
      awaiting_permission: "The changes look consistent. I need approval to run the test suite.",
    }[state];
    messages.push({
      messageId: fixtureId(22),
      role: "assistant",
      text: reply,
      simulated: false,
      createdAt: updatedAt,
    });
  }
  const turn: Turn = {
    turnId: fixtureId(23),
    requestId: fixtureId(24),
    conversationId,
    userMessageId: messages[0].messageId,
    messageIds: messages.map((m) => m.messageId),
    state,
    createdAt,
    updatedAt,
    finishedAt:
      state === "failed" || state === "stopped" || state === "outcome_unknown" ? updatedAt : null,
    stopReason: state === "stopped" ? "end_turn" : null,
    failure: state === "failed" ? "auth_required" : null,
    permissions:
      state === "awaiting_permission"
        ? [
            {
              permissionId: fixtureId(25),
              expiresAt: Date.now() + 900_000,
              tool: {
                toolCallId: "tests",
                title: "Run workspace tests",
                command:
                  "pnpm test apps/gateway/src/components/runtime-wizard.spec.ts apps/gateway/src/dashboard.spec.ts",
                paths: [agent.workspace],
              },
              options: [
                { optionId: "yes", name: "Run tests", kind: "allow_once" },
                { optionId: "no", name: "Skip tests", kind: "reject_once" },
              ],
            },
          ]
        : [],
    tools:
      source === "telegram" && state === "stopped"
        ? [
            {
              toolCallId: "file",
              position: 2,
              kind: "read",
              title: "Read deployment script",
              status: "completed",
            },
            {
              toolCallId: "tests",
              position: 2,
              kind: "execute",
              title: "Run workspace tests",
              status: "completed",
            },
          ]
        : [],
    freshContext: false,
    choiceBy: state === "awaiting_context" ? Date.now() + 300000 : null,
    reconnecting: false,
    promptAuthorized: state !== "failed" && state !== "awaiting_context",
  };
  return {
    conversationId,
    cursor: 1,
    availability: "available",
    turns: [turn],
    conversation: {
      conversationId,
      agentName: agent.name,
      agentId: agent.agentId,
      title: "Deployment review",
      canSend: source === "web",
      source,
      status: source === "web" ? "active" : "read-only",
      createdAt,
      lastActivityAt: updatedAt,
      preview: messages.at(-1)!.text,
      archivedAt: null,
      readOnlyReason: null,
      agentDeleted: false,
      agentAvailable: true,
      messageCount: messages.length,
      messages,
      snapshot: {
        daemonId: host.daemonId,
        daemonName: host.name,
        runtimeId: agent.runtimeId,
        workspace: agent.workspace,
        environmentRevision: agent.environmentRevision,
      },
    },
  };
}

export function telegramAuditFixture(
  { conversation, turns: [turn] }: Snapshot,
  last: "sent" | "pending" | "unknown" = "sent",
): Audit {
  return {
    conversationId: conversation.conversationId,
    agentId: conversation.agentId,
    botId: fixtureId(30),
    username: "studio_bot",
    chatId: "-10",
    topicId: "8",
    revision: 1,
    active: true,
    paused: false,
    retired: null,
    inputs: [
      {
        requestId: turn.requestId,
        turnId: turn.turnId,
        messageId: turn.userMessageId,
        originalTurn: null,
        senderId: "12",
        sender: "Anna",
        telegramMessageId: "41",
        disposition: "started",
        text: reviewRequest,
      },
    ],
    deliveries:
      turn.state === "awaiting_context"
        ? []
        : ["answer", "tools", "answer"].map((kind, index) => ({
            kind,
            requestId: turn.requestId,
            state: index === 2 ? last : "sent",
            messageId: String(42 + index),
            diagnostic: index === 2 && last === "unknown" ? "Delivery interrupted" : null,
          })),
    decisions: [],
  };
}
