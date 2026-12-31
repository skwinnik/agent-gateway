// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { defaults } from "../telegram/policy";
import { client, ManagementError } from "../client";
import type { Agent, Conversation } from "../resources";
import type { Daemon } from "../contract";
import { AgentDetail } from "./agent-detail";

const host: Daemon = {
  name: "Mac",
  daemonId: crypto.randomUUID(),
  os: "darwin",
  version: "1",
  state: "online",
};
const agent: Agent = {
  name: "Developer",
  agentId: crypto.randomUUID(),
  daemonId: host.daemonId,
  runtimeId: "work",
  workspace: "/app",
  environmentRevision: 1,
  available: true,
  unavailableReason: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  chatCount: 3,
  writableChatCount: 2,
};
const { agentId } = agent;
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
function configuration(a = agent) {
  vi.spyOn(client, "getAgent").mockResolvedValue(a);
  vi.spyOn(client, "listConnections").mockRejectedValue(Error());
  vi.spyOn(client, "runtimes").mockResolvedValue({
    revision: "a".repeat(64),
    runtimes: [{ runtimeId: "work", command: "test" }],
  });
  const edit = vi.spyOn(client, "editAgent").mockResolvedValue(agent);
  render(createElement(AgentDetail, { agentId, configuration: true, daemons: [host] }));
  return edit;
}
const click = (text: string) => fireEvent.click(screen.getByRole("button", { name: text }));
test("keeps agent configuration, rename and New chat independent of Telegram failures", async () => {
  const edit = configuration();
  const conversationId = crypto.randomUUID();
  const start = vi
    .spyOn(client, "createConversation")
    .mockResolvedValue({ conversationId } as Conversation);
  await screen.findByText(/Telegram unavailable/);
  expect(screen.getByText("Basics")).toBeTruthy();
  expect(screen.getByText("Environment")).toBeTruthy();
  expect(screen.getByText(agent.workspace)).toBeTruthy();
  expect(screen.getByRole("link", { name: "3 chats" }).getAttribute("href")).toBe(
    "#/chats?agentId=" + agentId,
  );
  click("Edit");
  fireEvent.change(screen.getByLabelText("Agent name"), { target: { value: "Other" } });
  click("Save changes");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(edit).toHaveBeenCalledExactlyOnceWith(agentId, { name: "Other" });
  click("Edit");
  click("Change environment");
  await screen.findByRole("combobox", { name: "Runtime" });
  fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "/new" } });
  expect(screen.getByRole("alert").textContent).toContain("2 chats");
  click("Cancel");
  click("New chat");
  await waitFor(() => expect(location.hash).toBe("#/chats/" + conversationId));
  expect(start).toHaveBeenCalledExactlyOnceWith(agentId);
});
test("repairs an unavailable binding or confirms deletion for this ID", async () => {
  const edit = configuration({ ...agent, available: false, unavailableReason: "runtime_deleted" });
  const remove = vi.spyOn(client, "deleteAgent").mockResolvedValue();
  await screen.findByText("Unavailable");
  expect(screen.getByRole("button", { name: "New chat" }).hasAttribute("disabled")).toBe(true);
  click("Repair environment");
  click("Rebind");
  await screen.findByRole("combobox", { name: "Runtime" });
  click("Rebind agent");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(edit).toHaveBeenCalledExactlyOnceWith(agentId, {
    name: agent.name,
    runtimeId: "work",
    daemonId: agent.daemonId,
    workspace: "/app",
  });
  click("Delete agent");
  click("Cancel");
  expect(remove).not.toHaveBeenCalled();
  click("Delete agent");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(agentId)).toBeTruthy();
  fireEvent.click(dialog.getByText("Delete agent"));
  await waitFor(() => expect(location.hash).toBe("#/agents"));
  expect(remove).toHaveBeenCalledExactlyOnceWith(agentId);
});

function integrations() {
  vi.spyOn(client, "getAgent").mockResolvedValue(agent);
  vi.spyOn(client, "listConnections").mockResolvedValue({ connections: [] });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots: [] });
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent] });
  return vi.spyOn(client, "listConversations").mockResolvedValue({ conversations: [] });
}
test("lists the five most recent chats for just this agent, retaining read-only links", async () => {
  const list = integrations();
  const chat = {
    agentId,
    agentName: agent.name,
    source: "web",
    archivedAt: null,
    status: "active" as const,
    preview: null,
    canSend: true,
  };
  const rows = Array.from({ length: 6 }, (_, i) => ({
    ...chat,
    conversationId: crypto.randomUUID(),
    lastActivityAt: new Date(i * 1000).toISOString(),
    title: "Chat " + i,
  }));
  list.mockResolvedValue({
    conversations: [
      ...rows.slice(0, 5),
      { ...rows[5], source: "telegram", status: "read-only", canSend: false },
      { ...rows[5], agentId: crypto.randomUUID(), title: "Unrelated" },
    ],
  });
  const start = vi.spyOn(client, "createConversation");
  render(createElement(AgentDetail, { agentId, configuration: false }));
  await screen.findByText("No connected bots");
  const recent = within(screen.getByRole("region", { name: "Recent chats" }));
  expect(list).toHaveBeenCalledWith({ agentId });
  expect(recent.getAllByRole("link").map((a) => a.textContent?.slice(0, 6))).toEqual([
    "View a",
    "Chat 5",
    "Chat 4",
    "Chat 3",
    "Chat 2",
    "Chat 1",
  ]);
  expect(recent.getByText("Telegram · Read-only")).toBeTruthy();
  expect(recent.getByText("Chat 5").closest("a")?.getAttribute("href")).toBe(
    "#/chats/" + rows[5].conversationId + "?agentId=" + agentId + "&status=read-only",
  );
  expect(recent.getByText("View all chats").getAttribute("href")).toBe(
    "#/chats?agentId=" + agentId,
  );
  expect(start).not.toHaveBeenCalled();
});
test("keeps an empty chat list accessible when bot accounts fail", async () => {
  integrations();
  vi.mocked(client.listBots).mockRejectedValue(Error());
  render(createElement(AgentDetail, { agentId, configuration: false }));
  await screen.findByText(/Could not load Telegram bots/);
  expect(screen.getByText(/No recent chats/)).toBeTruthy();
});

test("a failed agent read alone never offers cleanup", async () => {
  integrations();
  vi.mocked(client.getAgent).mockRejectedValue(Error());
  const read = vi.spyOn(client, "getConnection");
  render(createElement(AgentDetail, { agentId, botId: crypto.randomUUID(), configuration: false }));
  await screen.findByText(/Could not load agent/);
  expect(read).not.toHaveBeenCalled();
  expect(screen.queryByText("Disconnect")).toBeNull();
});
test.each([true, false])(
  "restricts cleanup to a confirmed deleted pair and reviews release with fallback=%s",
  async (fallback) => {
    integrations();
    const botId = crypto.randomUUID(),
      ownerId = crypto.randomUUID();
    vi.mocked(client.getAgent).mockRejectedValue(new ManagementError("agent_not_found", "Deleted"));
    vi.mocked(client.listConnections).mockRejectedValue(
      new ManagementError("agent_not_found", "Deleted"),
    );
    vi.mocked(client.listAgents).mockResolvedValue({
      agents: [{ ...agent, agentId: ownerId, name: "DevOps" }],
    });
    const bot = {
      botId,
      enabled: true,
      revision: 1,
      connectedAgentIds: [ownerId, agentId],
      identity: {
        id: "100",
        usernames: ["test_bot"],
        privacy: true,
        privateTopics: false,
        canJoin: true,
      },
      status: "polling" as const,
      diagnostic: null,
    };
    vi.spyOn(client, "getBot").mockResolvedValue(bot);
    const pair = {
      agentId,
      botId,
      enabled: true,
      revision: 1,
      settings: {
        ...defaults(),
        groups: [
          {
            chatId: "-5",
            topicScope: "selected" as const,
            topics: [{ topicId: "general" }],
            response: "addressed" as const,
            audience: { kind: "selected" as const, users: ["12"] },
          },
        ],
      },
    };
    const read = vi.spyOn(client, "getConnection").mockResolvedValue(pair);
    const edit = vi
      .spyOn(client, "editConnection")
      .mockResolvedValue({ ...pair, enabled: false, revision: 2 });
    const remove = vi.spyOn(client, "deleteConnection").mockResolvedValue();
    vi.spyOn(client, "getAssignments").mockResolvedValue({
      revision: 2,
      botId,
      assignments: fallback
        ? [{ kind: "all", chatId: "-5", ownerId, enabled: true, audience: { kind: "everyone" } }]
        : [],
    });
    render(createElement(AgentDetail, { agentId, botId, configuration: false }));
    await screen.findByText("Deleted agent");
    expect(read).toHaveBeenCalledWith(agentId, botId);
    expect(screen.queryByText(/Settings|New chat|Check readiness|Connect bot/)).toBeNull();
    read.mockResolvedValue({ ...pair, enabled: false, revision: 2 });
    vi.mocked(client.getBot).mockResolvedValue({ ...bot, revision: 2 });
    click("Disable");
    await waitFor(() => expect(screen.getByText("Confirm").hasAttribute("disabled")).toBe(false));
    click("Confirm");
    await screen.findByText("Disabled");
    expect(edit).toHaveBeenCalledExactlyOnceWith(agentId, botId, { revision: 1, enabled: false });
    expect(screen.queryByText("Enable")).toBeNull();
    const line = fallback ? /General.*DevOps.*Everyone/ : /General.*No access/;
    click("Disconnect");
    await screen.findByText(line);
    click("Cancel");
    expect(remove).not.toHaveBeenCalled();
    click("Disconnect");
    await screen.findByText(line);
    click("Confirm");
    await waitFor(() => expect(location.hash).toBe("#/gateways/telegram/" + botId));
    expect(remove).toHaveBeenCalledExactlyOnceWith(agentId, botId, 2);
  },
);
