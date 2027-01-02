// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { client, ManagementError } from "../client";
import type { Agent, BotAccount, ConnectionRecord } from "../resources";
import { defaults } from "../telegram/policy";
import { AgentIntegrations, ConnectionCard } from "./agent-integrations";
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
  vi.spyOn(client, "getBotManagement").mockResolvedValue({ accounts: [] });
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent] });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots });
  const refresh = vi.fn().mockResolvedValue(undefined);
  const view = (connections: ConnectionRecord[]) =>
    createElement(AgentIntegrations, { agent: { ...agent, available }, connections, refresh });
  return { ...render(view(connections)), view, refresh };
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
async function chooseTelegram() {
  const panel = within(screen.getByRole("region", { name: "Integrations" }));
  const trigger = await panel.findByRole("button", { name: "Connect" });
  expect(panel.queryByRole("heading", { name: "Integrations" })).toBeNull();
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Telegram bot" }));
  await screen.findByRole("dialog", { name: "Connect Telegram bot", description: agent.name });
}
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
  await chooseTelegram();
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
  await chooseTelegram();
  const picker = screen.getByRole("combobox", { name: "Telegram bot" });
  fireEvent.keyDown(picker, { key: "ArrowDown" });
  const list = within(await screen.findByRole("listbox"));
  expect(list.getAllByRole("option")).toHaveLength(1);
  fireEvent.click(list.getByRole("option", { name: "@test_bot" }));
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
  const control = screen.getByRole("switch", { name: "Connection to @test_bot", checked: false });
  expect(screen.queryByText(/^(Enabled|Disabled|Enable|Disable)$/)).toBeNull();
  expect(screen.getByRole("article").textContent).not.toContain(bot.identity.id);
  expect(screen.getByText("0 (off)")).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { checked: false }));
  await screen.findByText(/No access grants/);
  expect(control.getAttribute("aria-checked")).toBe("false");
  click("Cancel");
  expect(edit).not.toHaveBeenCalled();
  fireEvent.click(control);
  await confirm();
  expect(edit).toHaveBeenCalledWith(agentId, botId, { revision: 1, enabled: true });
  ui.rerender(ui.view([{ ...pair, enabled: true }]));
  fireEvent.click(screen.getByRole("switch", { checked: true }));
  expect(screen.getByRole("dialog").textContent).toContain("Stop active work");
  expect(control.getAttribute("aria-checked")).toBe("true");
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
  vi.spyOn(client, "getDirectory").mockResolvedValue({
    users: [{ userId: "32", name: "Robin" }],
    groups: [{ chatId: "-5", name: "Team", topics: [] }],
  });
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
  fireEvent.click(screen.getByRole("switch", { checked: false }));
  const exception = (await screen.findByText("Reserved exception")).closest("section")!;
  expect(exception.textContent).toMatch(/General.*Unavailable.*Disabled.*Robin/);
  const grant = within(screen.getByRole("dialog")).getByText("All topics").closest("section")!;
  expect(grant.textContent).toMatch(/Developer.*Enabled.*Everyone/);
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
  fireEvent.click(screen.getByRole("switch", { checked: false }));
  await screen.findByText(/Could not verify the current assignments/);
  expect(screen.getByText("Confirm").hasAttribute("disabled")).toBe(true);
  expect(edit).not.toHaveBeenCalled();
});

test("unavailable agents keep access to their saved connections but cannot add a bot", async () => {
  vi.spyOn(client, "getAssignments").mockResolvedValue({ botId, revision: 1, assignments: [] });
  const ui = mount([bot], [pair], false);
  await screen.findByText("@test_bot");
  expect(screen.getByRole("button", { name: "Connect" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("switch").hasAttribute("disabled")).toBe(true);
  ui.rerender(ui.view([{ ...pair, enabled: true }]));
  fireEvent.click(screen.getByRole("switch", { checked: true }));
  expect(screen.getByRole("dialog", { name: "Disable connection" })).toBeTruthy();
  click("Cancel");
  expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe(
    "#/agents/" + agentId + "?bot=" + botId,
  );
  click("Disconnect");
  expect(screen.getByRole("dialog")).toBeTruthy();
});

test("rejects a stale disable review after refresh", async () => {
  const write = vi.spyOn(client, "editConnection");
  const active = { ...pair, enabled: true };
  const ui = mount([bot], [active]);
  fireEvent.click(await screen.findByRole("switch"));
  ui.rerender(ui.view([{ ...active, revision: 2 }]));
  await screen.findByText(/This connection changed/);
  expect(screen.getByRole("button", { name: "Confirm" }).hasAttribute("disabled")).toBe(true);
  expect(write).not.toHaveBeenCalled();
});

test("a rejected write leaves both saved switches unchanged", async () => {
  const secondId = crypto.randomUUID();
  const second = {
    ...bot,
    botId: secondId,
    identity: { ...bot.identity, usernames: ["other_bot"] },
  };
  const write = vi.spyOn(client, "editConnection").mockRejectedValue(Error());
  vi.spyOn(client, "getAssignments").mockResolvedValue({ botId, revision: 1, assignments: [] });
  mount([bot, second], [pair, { ...pair, botId: secondId, enabled: true }]);
  const first = await screen.findByRole("switch", { name: "Connection to @test_bot" });
  const other = screen.getByRole("switch", { name: "Connection to @other_bot" });
  fireEvent.click(first);
  await screen.findByText(/No access grants/);
  const confirm = screen.getByRole("button", { name: "Confirm" });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await screen.findByText(/Could not confirm the change/);
  expect(confirm.hasAttribute("disabled")).toBe(true);
  expect(write).toHaveBeenCalledExactlyOnceWith(agentId, botId, { revision: 1, enabled: true });
  click("Cancel");
  expect(first.getAttribute("aria-checked")).toBe("false");
  expect(other.getAttribute("aria-checked")).toBe("true");
});

test("retained connections allow cleanup without reactivation or settings", () => {
  render(createElement(ConnectionCard, { bot, connection: pair, open: false, reload: vi.fn() }));
  expect(screen.getByRole("switch", { checked: false }).hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
  expect(screen.getByRole("button", { name: "Disconnect" }).hasAttribute("disabled")).toBe(false);
});

function selectedCard() {
  vi.spyOn(client, "getDirectory").mockResolvedValue({ users: [], groups: [] });
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent] });
  vi.spyOn(client, "getAssignments").mockResolvedValue({ botId, revision: 1, assignments: [] });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots: [bot] });
  vi.spyOn(client, "getBotManagement").mockResolvedValue({ accounts: [] });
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
  "adds a missing %s in the draft and saves only IDs after a separate edit",
  async (kind) => {
    const challenge = {
      id: crypto.randomUUID(),
      botId,
      kind,
      revision: 1,
      chatId: kind === "topic" ? "-5" : null,
      expires: Date.now() + 300000,
      command: "/connect test",
      candidate: null,
      state: "waiting" as const,
    };
    const candidate =
      kind === "user"
        ? { kind, userId: "12", name: "Observed" }
        : kind === "group"
          ? { kind, chatId: "-5", name: "Observed" }
          : { kind, chatId: "-5", groupName: "Team", topicId: "17", name: "Observed" };
    vi.spyOn(client, "startDirectoryDiscovery").mockResolvedValue(challenge);
    const cancel = vi.spyOn(client, "cancelDirectoryDiscovery").mockResolvedValue();
    vi.spyOn(client, "getDirectoryDiscovery").mockResolvedValue({
      ...challenge,
      state: "matched",
      candidate,
    });
    vi.spyOn(client, "confirmDirectoryDiscovery").mockResolvedValue(candidate);
    const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
    await selectedCard();
    const directory = vi.mocked(client.getDirectory);
    fireEvent.click(screen.getByText("Enable private chats"));
    async function pick(label: string, option: string) {
      const trigger = screen.getByRole("combobox", { name: label });
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
      fireEvent.keyDown(await screen.findByRole("option", { name: option }), { key: "Enter" });
      return trigger;
    }
    if (kind === "topic") {
      directory.mockResolvedValue({
        users: [],
        groups: [{ chatId: "-5", name: "Team", topics: [] }],
      });
      fireEvent.focus(window);
      await pick("Choose group", "Team");
    }
    const label =
      kind === "topic" ? "Choose topic" : kind === "user" ? "Private users" : "Choose group";
    const trigger = await pick(label, "Add " + kind);
    await screen.findByText(challenge.command);
    click("Cancel");
    expect(cancel).toHaveBeenCalledWith(botId, challenge.id);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.getByText("Save settings")).toBeTruthy();
    await pick(label, "Add " + kind);
    await screen.findByText(challenge.command);
    expect(client.startDirectoryDiscovery).toHaveBeenLastCalledWith(botId, {
      kind,
      revision: 1,
      ...(kind === "topic" && { chatId: "-5" }),
    });
    click("Check for match");
    await screen.findByText(/Observed/);
    click("Save " + kind);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(edit).not.toHaveBeenCalled();
    click("Save settings");
    await waitFor(() => expect(edit).toHaveBeenCalledOnce());
    const [a, b, input] = edit.mock.calls[0];
    expect([a, b]).toEqual([agentId, botId]);
    expect(Object.keys(input).sort()).toEqual(["revision", "settings"]);
    expect(input.settings?.private.enabled).toBe(true);
    if (kind === "user") expect(input.settings?.private.users).toEqual(["12"]);
    else
      expect(input.settings?.groups[0]).toMatchObject({
        chatId: "-5",
        topicScope: "selected",
        topics: kind === "topic" ? [{ topicId: "17" }] : [],
      });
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
  expect(screen.getByText("Review group privacy").textContent).toContain("General");
  expect(screen.queryByText(/-5\/general/)).toBeNull();
  expect(screen.queryByText("Other agent")).toBeNull();
});

test.each(["return", "lost", "navigated"])(
  "reviews a managed bot with an already connected manager and an existing choice on %s",
  async (outcome) => {
    const child = {
      ...bot,
      botId: crypto.randomUUID(),
      identity: { ...bot.identity, id: "200", usernames: ["child_bot"] },
      connectedAgentIds: [],
    };
    const existing = {
      ...child,
      botId: crypto.randomUUID(),
      identity: { ...bot.identity, id: "300", usernames: ["existing_bot"] },
    };
    const requestId = crypto.randomUUID();
    const connect = vi
      .spyOn(client, "createConnection")
      .mockResolvedValue({ ...pair, botId: child.botId, revision: 2 });
    const edit = vi.spyOn(client, "editConnection");
    const read = vi
      .spyOn(client, "getAgent")
      .mockResolvedValue({ ...agent, available: outcome !== "lost" });
    vi.spyOn(client, "getBot").mockResolvedValue(child);
    vi.spyOn(client, "getManagedRequest").mockResolvedValue({
      requestId,
      botId,
      revision: 1,
      expiresAt: new Date().toISOString(),
      state: "matched",
      registeredBotId: null,
      name: "Child",
      username: "child_bot",
      candidate: {
        creatorUserId: "55",
        telegramBotId: "200",
        name: "Child",
        creatorName: "Anne",
        username: "child_bot",
      },
    });
    const register = vi.spyOn(client, "confirmManagedRequest").mockImplementation(async () => {
      vi.mocked(client.listBots).mockResolvedValue({ bots: [bot, existing, child] });
      if (outcome === "navigated") location.hash = "#/chats";
      return child;
    });
    location.hash = "#/agents/" + agentId;
    mount([bot, existing], [pair]);
    vi.mocked(client.getBotManagement).mockResolvedValue({
      accounts: [
        {
          botId,
          managerMode: true,
          revision: 1,
          status: "ready",
          diagnostic: null,
          managedBy: null,
          requestIds: [requestId],
        },
      ],
    });
    fireEvent.focus(window);
    await chooseTelegram();
    expect(screen.getByRole("combobox", { name: "Telegram bot" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Review request.*test_bot/ }));
    fireEvent.click(await screen.findByText("Register bot"));
    await waitFor(() => expect(register).toHaveBeenCalledOnce());
    expect(connect).not.toHaveBeenCalled();
    if (outcome === "return") {
      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: "Telegram bot" }).textContent).toContain(
          "@child_bot",
        ),
      );
      expect(read).toHaveBeenCalledWith(agentId);
      click("Connect");
      await waitFor(() => expect(connect).toHaveBeenCalledExactlyOnceWith(agentId, child.botId, 1));
      expect(await connect.mock.results[0].value).toMatchObject({
        enabled: false,
        settings: defaults(),
      });
    } else if (outcome === "lost") {
      expect((await screen.findByText("Open bot")).getAttribute("href")).toBe(
        "#/gateways/telegram/" + child.botId,
      );
      expect(screen.getByRole("button", { name: "Connect" }).hasAttribute("disabled")).toBe(true);
    } else expect(location.hash).toBe("#/chats");
    expect(edit).not.toHaveBeenCalled();
  },
);

test("rechecks the audience at the paused revision and warns before enabling", async () => {
  mount([bot], [pair]);
  vi.mocked(client.getBotManagement).mockResolvedValue({
    accounts: [
      {
        botId,
        revision: 1,
        status: "off",
        managerMode: false,
        diagnostic: null,
        managedBy: { managerBotId: crypto.randomUUID(), reportedUserId: "99", userChanged: true },
        requestIds: [],
      },
    ],
  });
  fireEvent.focus(window);
  const preview = vi
    .spyOn(client, "getAssignments")
    .mockResolvedValue({ botId, revision: 2, assignments: [] });
  const edit = vi.spyOn(client, "editConnection");
  await screen.findByText(/different user ID \(99\)/);
  expect(screen.queryByRole("link", { name: /Replace the token/ })).toBeNull();
  expect(screen.queryByText("Rotate token")).toBeNull();
  fireEvent.click(screen.getByRole("switch", { checked: false }));
  await screen.findByText(/Could not verify the current assignments/);
  expect(screen.getByRole("dialog").textContent).toContain("different user ID (99)");
  expect(screen.getByText("Confirm").hasAttribute("disabled")).toBe(true);
  expect(preview).toHaveBeenCalledWith(botId);
  expect(edit).not.toHaveBeenCalled();
});

const parent = {
  ...bot,
  botId: crypto.randomUUID(),
  identity: { ...bot.identity, id: "200", usernames: ["parent_bot"] },
};
const root = {
  botId: parent.botId,
  revision: 1,
  managerMode: true,
  status: "ready" as const,
  diagnostic: null,
  requestIds: [],
  managedBy: null,
};
const nested = {
  ...root,
  botId,
  managedBy: { managerBotId: parent.botId, reportedUserId: "99", userChanged: false },
};
function linkedCard() {
  const view = mount([bot, parent], [pair]);
  const summary = vi
    .mocked(client.getBotManagement)
    .mockResolvedValue({ accounts: [root, nested] });
  fireEvent.focus(window);
  return { ...view, summary };
}

test("changes the integration action only after a refreshed parent link", async () => {
  const { summary } = linkedCard();
  await screen.findByText("Rotate token");
  summary.mockResolvedValue({ accounts: [{ ...root, managerMode: false, status: "off" }, nested] });
  fireEvent(window, new Event("online"));
  await screen.findByText(/Restore the manager/);
  expect(screen.getByText("Rotate token").hasAttribute("disabled")).toBe(true);
  expect(screen.queryByText(/Replace the token|Recover token|^Change$/)).toBeNull();
  summary.mockResolvedValue({ accounts: [{ ...nested, managedBy: null }] });
  fireEvent.focus(window);
  await waitFor(() => expect(screen.queryByText("Rotate token")).toBeNull());
  expect(screen.getByRole("link", { name: "@test_bot" }).getAttribute("href")).toBe(
    "#/gateways/telegram/" + botId,
  );
});

test.each(["stale", "missing", "failed"])(
  "keeps connection controls during a %s management read",
  async (kind) => {
    const { summary } = linkedCard();
    await screen.findByText("Rotate token");
    if (kind === "failed") summary.mockRejectedValueOnce(Error());
    else
      summary.mockResolvedValueOnce({
        accounts: kind === "stale" ? [nested, { ...root, revision: 2 }] : [],
      });
    fireEvent.focus(window);
    await screen.findByText("Retry");
    expect(screen.queryByText("Rotate token")).toBeNull();
    expect(screen.getByText("Disconnect")).toBeTruthy();
    click("Retry");
    await screen.findByText("Rotate token");
  },
);

test("cancels, rejects stale confirmation and retries uncertainty only on explicit approval", async () => {
  const { summary } = linkedCard();
  const rotate = vi
    .spyOn(client, "rotateManagedToken")
    .mockRejectedValueOnce(new ManagementError("telegram_rotation_uncertain", "Unconfirmed"))
    .mockResolvedValue(bot);
  fireEvent.click(await screen.findByText("Rotate token"));
  expect(screen.getByRole("dialog").textContent).toContain("@test_bot");
  click("Cancel");
  click("Rotate token");
  summary.mockResolvedValueOnce({ accounts: [{ ...root, status: "off" }, nested] });
  click("Confirm");
  await screen.findByText(/bot or manager changed/);
  expect(rotate).not.toHaveBeenCalled();
  click("Rotate token");
  summary.mockResolvedValueOnce({ accounts: [root, nested] }).mockResolvedValue({
    accounts: [
      { ...root, revision: 2 },
      { ...nested, revision: 3 },
    ],
  });
  vi.mocked(client.listBots).mockResolvedValue({
    bots: [
      { ...bot, revision: 3 },
      { ...parent, revision: 2 },
    ],
  });
  const confirmButton = screen.getByText("Confirm");
  fireEvent.click(confirmButton);
  fireEvent.click(confirmButton);
  await screen.findByText(/Rotation unconfirmed/);
  expect(rotate).toHaveBeenCalledExactlyOnceWith(botId, 1, 1);
  expect(screen.queryByText(/rotation successful|recover token/i)).toBeNull();
  click("Rotate token");
  await confirm();
  expect(rotate).toHaveBeenCalledTimes(2);
  expect(rotate).toHaveBeenLastCalledWith(botId, 3, 2);
});

test("keeps an unconfirmed rotation visible when the connection refresh fails", async () => {
  const { rerender, refresh } = linkedCard();
  vi.spyOn(client, "rotateManagedToken").mockRejectedValue(Error("offline"));
  fireEvent.click(await screen.findByText("Rotate token"));
  click("Confirm");
  await screen.findByText(/Rotation unconfirmed/);
  rerender(createElement(AgentIntegrations, { agent, refresh, failed: true }));
  expect(screen.getByText("Could not load connections.")).toBeTruthy();
  expect(screen.getByText(/Rotation unconfirmed for @test_bot/)).toBeTruthy();
});
