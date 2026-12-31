// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { client } from "../client";
import type { Agent, BotAccount, ConnectionRecord } from "../resources";
import { defaults } from "../telegram/policy";
import { AgentIntegrations } from "./agent-integrations";
import { Telegram } from "./telegram";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
const agentId = crypto.randomUUID(),
  botId = crypto.randomUUID();
const agent = { agentId, name: "Developer", available: true } as Agent;
const bot: BotAccount = {
  botId,
  revision: 1,
  identity: {
    id: "100",
    usernames: ["test_bot"],
    privacy: true,
    privateTopics: false,
    canJoin: true,
  },
  status: "idle",
  diagnostic: null,
  connectedAgentIds: [crypto.randomUUID()],
};
const pair: ConnectionRecord = {
  agentId,
  botId,
  revision: 1,
  enabled: false,
  settings: defaults(),
};
function mount(bots: BotAccount[], connections: ConnectionRecord[] = [], available = true) {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent] });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots });
  const refresh = vi.fn().mockResolvedValue(undefined);
  const view = (connections: ConnectionRecord[]) =>
    createElement(AgentIntegrations, { agent: { ...agent, available }, connections, refresh });
  return { ...render(view(connections)), view, refresh };
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
async function confirm() {
  const button = await screen.findByRole("button", { name: "Confirm" });
  await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
  fireEvent.click(button);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}
test("returns from first registration without creating a connection", async () => {
  const connect = vi.spyOn(client, "createConnection");
  vi.spyOn(client, "createBot").mockResolvedValue({ ...bot, connectedAgentIds: [] });
  const view = mount([]);
  await screen.findByText("Connect bot");
  click("Connect bot");
  expect(screen.getByRole("link", { name: "Add bot" }).getAttribute("href")).toBe(
    "#/gateways/telegram?agent=" + agentId,
  );
  view.unmount();
  render(createElement(Telegram, { returnAgentId: agentId }));
  fireEvent.change(await screen.findByLabelText("Bot token"), { target: { value: "100:test" } });
  click("Verify and add");
  await waitFor(() => expect(location.hash).toBe("#/agents/" + agentId));
  expect(connect).not.toHaveBeenCalled();
});
test("offers shared accounts, excludes this agent's pairs and connects the selected bot once", async () => {
  const other = {
    ...bot,
    botId: crypto.randomUUID(),
    identity: { ...bot.identity, id: "101", usernames: ["other_bot"] },
  };
  const connect = vi.spyOn(client, "createConnection").mockResolvedValue({ ...pair, revision: 2 });
  mount([other, bot], [{ ...pair, botId: other.botId }]);
  await screen.findByText("@other_bot");
  click("Connect bot");
  const picker = screen.getByRole("combobox", { name: "Telegram bot" });
  fireEvent.keyDown(picker, { key: "ArrowDown" });
  const list = within(await screen.findByRole("listbox"));
  expect(list.getAllByRole("option")).toHaveLength(1);
  fireEvent.click(list.getByRole("option", { name: /test_bot.*100/ }));
  click("Connect");
  await waitFor(() => expect(location.hash).toBe("#/agents/" + agentId + "?bot=" + botId));
  expect(connect).toHaveBeenCalledExactlyOnceWith(agentId, botId, 1);
});
test("enables, disables and disconnects the selected pair independently", async () => {
  vi.spyOn(client, "getAssignments").mockResolvedValue({ botId, revision: 1, assignments: [] });
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
  const remove = vi.spyOn(client, "deleteConnection").mockResolvedValue();
  const ui = mount([bot], [pair]);
  await screen.findByText("@test_bot");
  expect(screen.getByText("Disabled")).toBeTruthy();
  expect(screen.getByText("0 (off)")).toBeTruthy();
  click("Enable");
  await screen.findByText(/No access grants/);
  await confirm();
  expect(edit).toHaveBeenCalledWith(agentId, botId, { revision: 1, enabled: true });
  ui.rerender(ui.view([{ ...pair, enabled: true }]));
  click("Disable");
  await confirm();
  expect(edit).toHaveBeenLastCalledWith(agentId, botId, { revision: 1, enabled: false });
  click("Disconnect");
  click("Cancel");
  expect(remove).not.toHaveBeenCalled();
  click("Disconnect");
  await confirm();
  expect(remove).toHaveBeenCalledExactlyOnceWith(agentId, botId, 1);
});
test("reviews the audience and reserved exceptions before enabling only the pair", async () => {
  const accountEdit = vi.spyOn(client, "editBot");
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue({ ...pair, enabled: true });
  const read = vi.spyOn(client, "getAssignments").mockResolvedValue({
    botId,
    revision: 1,
    assignments: [
      {
        ownerId: agentId,
        kind: "all",
        chatId: "-5",
        enabled: false,
        audience: { kind: "everyone" },
      },
      {
        ownerId: bot.connectedAgentIds[0],
        kind: "topic",
        topicId: "general",
        chatId: "-5",
        enabled: false,
        audience: { kind: "selected", users: ["32"] },
      },
    ],
  });
  mount([bot], [pair]);
  await screen.findByText(/Bot idle/);
  click("Enable");
  await screen.findByText(/Exception.*General.*Disabled.*32/);
  expect(screen.getByText(/All topics.*Everyone/)).toBeTruthy();
  expect(screen.getByText(/Developer/)).toBeTruthy();
  expect(screen.queryByText(/enabled bot/i)).toBeNull();
  expect(edit).not.toHaveBeenCalled();
  await confirm();
  expect(read).toHaveBeenCalledExactlyOnceWith(botId);
  expect(edit).toHaveBeenCalledExactlyOnceWith(agentId, botId, { revision: 1, enabled: true });
  expect(accountEdit).not.toHaveBeenCalled();
});

test("blocks activation when the preview belongs to a different revision", async () => {
  const edit = vi.spyOn(client, "editConnection");
  vi.spyOn(client, "getAssignments").mockResolvedValue({ botId, revision: 2, assignments: [] });
  mount([bot], [pair]);
  await screen.findByText("@test_bot");
  click("Enable");
  await screen.findByText(/Could not verify the current assignments/);
  expect(screen.getByText("Confirm").hasAttribute("disabled")).toBe(true);
  expect(edit).not.toHaveBeenCalled();
});

test("unavailable agents keep access to their saved connections but cannot add a bot", async () => {
  vi.spyOn(client, "getAssignments").mockResolvedValue({ botId, revision: 1, assignments: [] });
  mount([bot], [pair], false);
  await screen.findByText("@test_bot");
  expect(screen.getByRole("button", { name: "Connect bot" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe(
    "#/agents/" + agentId + "?bot=" + botId,
  );
  click("Disconnect");
  expect(screen.getByRole("dialog")).toBeTruthy();
});

function selectedCard() {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent] });
  vi.spyOn(client, "getAssignments").mockResolvedValue({ botId, revision: 1, assignments: [] });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots: [bot] });
  render(
    createElement(AgentIntegrations, {
      agent,
      connections: [pair],
      selected: botId,
      refresh: vi.fn().mockResolvedValue(undefined),
    }),
  );
  return screen.findByText("Connection defaults");
}
test.each(["topic", "user", "group"] as const)(
  "shows and confirms only a detected %s after preview",
  async (kind) => {
    const d = {
      id: crypto.randomUUID(),
      agentId,
      botId,
      command: "/connect test",
      expires: Date.now() + 10000,
      kind,
      revision: 1,
      candidate: null,
      state: "waiting" as const,
    };
    vi.spyOn(client, "startDiscovery").mockResolvedValue(d);
    const cancel = vi.spyOn(client, "cancelDiscovery").mockResolvedValue(undefined);
    vi.spyOn(client, "getDiscovery").mockResolvedValue({
      ...d,
      state: "matched",
      candidate: {
        id: kind === "user" ? "12" : "-5",
        name: "Observed",
        ...(kind === "topic" && { topicId: "17" }),
      },
    });
    const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
    await selectedCard();
    const detect = "Detect " + kind + " from Telegram";
    click(detect);
    await screen.findByText(d.command);
    click("Cancel");
    expect(cancel).toHaveBeenCalledWith(agentId, botId, d.id);
    click(detect);
    await screen.findByText(d.command);
    click("Check for match");
    await screen.findByText(/Observed/);
    expect(screen.queryByText(d.command)).toBeNull();
    expect(edit).not.toHaveBeenCalled();
    click("Confirm " + kind);
    await waitFor(() => expect(edit).toHaveBeenCalledOnce());
    const [agent, bot, input] = edit.mock.calls[0];
    expect([agent, bot]).toEqual([agentId, botId]);
    expect(input.discoveryId).toBe(d.id);
    expect(client.startDiscovery).toHaveBeenCalledWith(agentId, botId, kind, 1);
    const change = input;
    expect(change.moves).toBeUndefined();
    if (kind === "topic")
      expect(change.settings?.groups[0]).toMatchObject({
        topicScope: "selected",
        topics: [{ topicId: "17" }],
      });
    if (kind === "user") expect(change.settings?.private.users).toEqual(["12"]);
  },
);
test("filters readiness to the selected pair and shared bot checks", async () => {
  await selectedCard();
  vi.spyOn(client, "checkConnection").mockResolvedValue({
    revision: 1,
    checkedAt: new Date().toISOString(),
    results: [
      { checkId: "polling", scope: botId, status: "ready", message: "Polling verified" },
      {
        checkId: "group_delivery",
        scope: "-5/general",
        agentId,
        status: "warning",
        message: "Review group privacy",
      },
      {
        checkId: "group_delivery",
        scope: "-5/8",
        agentId: crypto.randomUUID(),
        status: "blocked",
        message: "Other agent",
      },
    ],
  });
  await screen.findByText("@test_bot");

  click("Check readiness");
  await screen.findByText("Polling verified");
  expect(client.checkConnection).toHaveBeenCalledExactlyOnceWith(agentId, botId);
  expect(screen.getByText("Review group privacy")).toBeTruthy();
  expect(screen.queryByText("Other agent")).toBeNull();
});
