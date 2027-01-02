import { within } from "@testing-library/dom";
import { agentFixtures, daemonFixtures, fixtureId } from "../catalog/fixtures";
import { chatFixture } from "../catalog/chat";
import { page } from "../catalog/page";
import type { Scenario } from "../catalog/session";
import { mcpResponses } from "../catalog/mcp";
import { telegramScenario } from "../catalog/telegram";
import { agentLink, integrationsLink } from "../navigation";

export default { title: "Pages/Agents" };

function data(state?: "empty" | "deleted-daemon"): Scenario {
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

const { agent, other } = agentFixtures();
const route = "#/agents";
export const Empty = page({ route, data: () => data("empty") });
export const Populated = page({ route, data });
export const InitialFailure = page({ route, data, backend: "Disconnected" });
export const Create = page({
  route,
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Add agent" })).click();
    await view.findByLabelText("Agent name");
  },
});
export const EmptyGateways = page({ route: agentLink(agent.agentId), data });
export const Gateways = page({
  route: agentLink(agent.agentId),
  data: () => connectedAgent("connected"),
});
export const Configuration = page({ route: agentLink(agent.agentId) + "?tab=config", data });
export const UnavailableBinding = page({ route: agentLink(other.agentId) + "?tab=config", data });
export const DeletedDaemon = page({
  route: agentLink(other.agentId) + "?tab=config",
  data: () => data("deleted-daemon"),
});
export const OfflineDaemon = page({ route: agentLink(fixtureId(12)) + "?tab=config", data });
export const PendingDaemon = page({
  route: agentLink(agent.agentId) + "?tab=config",
  data: () => ({ ...data(), daemons: [{ ...agentFixtures().host, state: "pending" }] }),
});
export const UnknownDaemon = page({
  route: agentLink(agent.agentId) + "?tab=config",
  data: () => ({ ...data(), daemons: [] }),
});

export const RepairBinding = page({
  route: agentLink(other.agentId) + "?tab=config",
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findByRole("button", { name: "Edit" })).click();
    (await view.findByRole("button", { name: "Rebind" })).click();
    await view.findByRole("combobox", { name: "Runtime" });
  },
});
export const DeleteConfirmation = page({
  route,
  data,
  async prepare() {
    const view = within(document.body);
    (await view.findAllByRole("button", { name: "Delete agent" }))[0].click();
    await view.findByRole("dialog");
  },
});

import {
  catalog,
  piRuntime,
  local,
  selection,
  longModel,
  type ModelState,
} from "../catalog/providers";
import type { InstructionModes } from "@agent-gateway/protocol";
import type { Agent } from "../resources";
import { fireEvent, waitFor } from "@testing-library/dom";
function configure(
  kind: "pi" | "no-key" | "missing" | "external" | "unlisted" | "long",
  edit = true,
  modes?: InstructionModes,
  workspace = kind === "external" ? agent.workspace : "scratch",
) {
  return page({
    route: agentLink(agent.agentId) + "?tab=config",
    data() {
      const a: Agent = {
        ...agent,
        workspace,
        chatCount: 2,
        writableChatCount: 2,
        instructions: { mode: "append", text: "Answer in English.\nInclude the test results." },
      };
      if (kind !== "external") {
        a.runtimeId = piRuntime.runtimeId;
        a.modelSelection =
          kind === "no-key"
            ? { ...selection, providerId: local.providerId, keyId: null, model: "local-chat" }
            : kind === "unlisted"
              ? { ...selection, model: "archived-model" }
              : kind === "long"
                ? { ...selection, model: longModel }
                : selection;
      }
      return {
        ...data(),
        runtimes: [
          piRuntime,
          {
            runtimeId: agent.runtimeId,
            command: "external",
            lastCheck: modes ? { status: "passed" as const, instructionModes: modes } : undefined,
          },
        ],
        responses: {
          ...data().responses,
          ...catalog(kind === "missing"),
          getAgent: () => a,
          listAgents: () => ({ agents: [a] }),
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
export const PiConfiguration = { ...configure("pi", false), name: "Built-in Configuration" };
export const LongModelConfiguration = configure("long", false);
export const UnlistedModel = configure("unlisted");
export const EditPi = { ...configure("pi"), name: "Edit Built-in" };
export const EditPiHostPath = {
  ...configure("pi", true, undefined, "/srv/app"),
  name: "Edit Built-in Host Path",
};
export const ExternalNone = configure("external", false, undefined, "scratch");
export const NoKey = configure("no-key");
export const MissingProvider = configure("missing");
export const UnknownSupport = configure("external");
export const AppendOnly = configure("external", true, ["append"]);
export const BothModes = configure("external", true, ["append", "replace"]);
export const ContextDelivery = configure("external", true, []);
function create(pi: boolean, state: ModelState = "populated") {
  return page({
    route,
    data: () => ({
      ...data(),
      runtimes: [piRuntime, { runtimeId: "pi", command: "external" }],
      pending: state === "loading" ? "listProviderModels" : undefined,
      responses: { ...data().responses, ...catalog(false, state) },
    }),
    async prepare() {
      const view = within(document.body);
      (await view.findByRole("button", { name: "Add agent" })).click();
      const steps: [string, RegExp][] = [
        ["Daemon", /Build Mac online/],
        ["Runtime", pi ? /^Built-in$/ : /^pi$/],
      ];
      if (pi) {
        steps.push(["Provider", state === "no-key" ? /^Local$/ : /^Studio$/]);
        if (state !== "no-key") steps.push(["Key", /^Work$/]);
      }
      for (const [name, label] of steps) {
        const trigger = await waitFor(() => {
          const button = view.getByRole("combobox", { name });
          if (button.hasAttribute("disabled")) throw Error("Loading");
          return button;
        });
        fireEvent.keyDown(trigger, { key: "ArrowDown" });
        fireEvent.keyDown(await view.findByRole("option", { name: label }), { key: "Enter" });
        await waitFor(() => {
          if (!label.test(trigger.textContent ?? "")) throw Error("Selecting runtime");
        });
      }
      if (pi) {
        await view.findByRole("combobox", { name: "Model" });
        if (state === "manual") {
          (await view.findByText("Enter ID manually")).click();
          fireEvent.change(await view.findByLabelText("Model ID"), {
            target: { value: "custom-id" },
          });
        }
      }
      await view.findByRole("combobox", { name: "Workspace" });
    },
  });
}
export const CreatePi = { ...create(true), name: "Create Built-in" };
export const ModelsLoading = create(true, "loading");
export const ModelsEmpty = create(true, "empty");
export const ModelsFailed = create(true, "failed");
export const ModelsUnsupported = create(true, "unsupported");
export const ModelsWithoutKey = create(true, "no-key");
export const ManualModel = create(true, "manual");
export const CreateExternal = create(false);

function connectedAgent(variant: "empty" | "connected" | "conflict") {
  const scenario = telegramScenario();
  return { ...scenario, responses: { ...scenario.responses, ...mcpResponses(variant) } };
}
function integrations(variant: "empty" | "connected" | "conflict", filtered = false) {
  return page({
    route: integrationsLink(agent.agentId),
    data: () => connectedAgent(variant),
    async prepare() {
      const view = within(document.body);
      await view.findByRole("button", { name: "Connect" });
      if (variant === "empty") await view.findByText("No MCP servers connected");
      else await view.findByText("Disabled", { selector: "dt" });
      if (!filtered) return;
      (await view.findByRole("button", { name: "Edit access" })).click();
      fireEvent.change(await view.findByRole("searchbox"), { target: { value: "issue" } });
      fireEvent.keyDown(await view.findByRole("button", { name: "Set access for 2 matching" }), {
        key: "Enter",
      });
      fireEvent.keyDown(await view.findByRole("menuitem", { name: "Ask" }), { key: "Enter" });
      if (variant === "conflict") {
        (await view.findByRole("button", { name: "Save" })).click();
        await view.findByRole("button", { name: "Reload" });
      }
    },
  });
}
export const EmptyIntegrations = integrations("empty");
export const Integrations = integrations("connected");
export const FilteredTools = integrations("connected", true);
export const AccessConflict = integrations("conflict", true);
