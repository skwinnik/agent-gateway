import type { Message, Snapshot, Turn } from "../resources";
import { agentFixtures, fixtureId } from "./fixtures";

export const conversationId = fixtureId(20);
export const reviewRequest = "Review the changes to the deployment script and check the tests.";

export function chatFixture(
  state: "stopped" | "running" | "awaiting_permission" | "failed",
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
  if (state !== "failed") {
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
    finishedAt: state === "failed" || state === "stopped" ? updatedAt : null,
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
                command: "pnpm test",
                paths: [agent.workspace],
              },
              options: [
                { optionId: "yes", name: "Run tests", kind: "allow_once" },
                { optionId: "no", name: "Skip tests", kind: "reject_once" },
              ],
            },
          ]
        : [],
    tools: [],
    freshContext: false,
    choiceBy: null,
    reconnecting: false,
    promptAuthorized: state !== "failed",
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
      canSend: true,
      source: "web",
      status: "active",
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
