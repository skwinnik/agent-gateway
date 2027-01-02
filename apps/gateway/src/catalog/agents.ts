import type { InstructionModes } from "@agent-gateway/protocol";
import { waitFor, within } from "@testing-library/dom";
import { agentLink } from "../navigation";
import type { Agent } from "../resources";
import { chatFixture } from "./chat";
import { agentFixtures, daemonFixtures, fixtureId } from "./fixtures";
import { mcpResponses } from "./mcp";
import { page } from "./page";
import { catalog, local, longModel, piRuntime, selection } from "./providers";
import type { Scenario } from "./session";
import { telegramScenario } from "./telegram";

export function agentScenario(state?: "empty" | "deleted-daemon"): Scenario {
  const { host, agent, other } = agentFixtures();
  const { offline } = daemonFixtures();
  const empty = state === "empty";
  if (state === "deleted-daemon") {
    other.daemonId = fixtureId(4);
    other.unavailableReason = "daemon_deleted";
  }
  const chat = chatFixture("stopped");
  const agents = empty
    ? []
    : [
        {
          ...agent,
          workspace:
            "/srv/workspaces/development/gateway/integration-tests/automation/long-running-release-verification",
          chatCount: 1,
          writableChatCount: 1,
        },
        other,
        { ...agent, name: "Reviewer", agentId: fixtureId(12), daemonId: offline.daemonId },
      ];
  return {
    daemons: [host, offline],
    chat,
    runtimes: [{ runtimeId: "work", command: "agent --acp" }],
    responses: {
      ...mcpResponses(),
      listAgents: () => ({ agents }),
      getAgent(id) {
        const match = agents.find((a) => a.agentId === id);
        if (!match) throw new Error("Missing agent");
        return match;
      },
      listBots: () => ({ bots: [] }),
      getBotManagement: () => ({ accounts: [] }),
      listConnections: () => ({ connections: [] }),
      listConversations: () => ({ conversations: empty ? [] : [chat.conversation] }),
      getConversation: () => chat.conversation,
    },
  };
}

export function connectedAgent(variant: "empty" | "connected" | "conflict") {
  const scenario = telegramScenario();
  return { ...scenario, responses: { ...scenario.responses, ...mcpResponses(variant) } };
}

export function configure(
  kind: "pi" | "no-key" | "missing" | "external" | "unlisted" | "long",
  edit = true,
  modes?: InstructionModes,
  workspace = kind === "external" ? agentFixtures().agent.workspace : "scratch",
) {
  return page({
    route: agentLink(agentFixtures().agent.agentId) + "?tab=config",
    data() {
      const { agent } = agentFixtures();
      const scenario = agentScenario();
      const configured: Agent = {
        ...agent,
        workspace,
        chatCount: 2,
        writableChatCount: 2,
        instructions: { mode: "append", text: "Answer in English.\nInclude the test results." },
      };
      if (kind !== "external") {
        configured.runtimeId = piRuntime.runtimeId;
        configured.modelSelection =
          kind === "no-key"
            ? { ...selection, providerId: local.providerId, keyId: null, model: "local-chat" }
            : kind === "unlisted"
              ? { ...selection, model: "archived-model" }
              : kind === "long"
                ? { ...selection, model: longModel }
                : { ...selection };
      }
      return {
        ...scenario,
        runtimes: [
          piRuntime,
          {
            runtimeId: agent.runtimeId,
            command: "external",
            lastCheck: modes ? { status: "passed" as const, instructionModes: modes } : undefined,
          },
        ],
        responses: {
          ...scenario.responses,
          ...catalog(kind === "missing"),
          getAgent: () => configured,
          listAgents: () => ({ agents: [configured] }),
        },
      };
    },
    async prepare() {
      const view = within(document.body);
      const button = await view.findByRole("button", { name: "Edit" });
      if (edit) {
        button.click();
        await view.findByLabelText("Instructions");
        if (kind === "unlisted" || kind === "no-key") {
          await waitFor(() => {
            const refresh = view.getByLabelText("Refresh models");
            if (refresh.hasAttribute("disabled")) throw Error("Loading keys");
            refresh.click();
          });
          await waitFor(() => {
            if (view.getByRole("combobox", { name: "Model" }).hasAttribute("disabled"))
              throw Error("Loading models");
          });
        }
      }
    },
  });
}
