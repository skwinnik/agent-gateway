// @vitest-environment happy-dom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { client, ManagementError } from "../client";
import type { Agent, BotAccount, BotManagement } from "../resources";
import { Telegram } from "./telegram";
import { AppSidebar } from "./app-sidebar";
import { Dashboard } from "../dashboard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
const agentId = crypto.randomUUID(),
  id = crypto.randomUUID();
const agent = { name: "Developer", agentId, runtimeId: "work", available: true } as Agent;
const b: BotAccount = {
  botId: id,
  identity: {
    id: "100",
    usernames: ["test_bot"],
    privacy: true,
    privateTopics: false,
    canJoin: true,
  },
  connectedAgentIds: [agentId],
  revision: 1,
  status: "idle",
  diagnostic: null,
};
const off: BotManagement = {
  botId: id,
  revision: 1,
  managerMode: false,
  status: "off",
  managedBy: null,
  diagnostic: null,
  requestIds: [],
};
const ready: BotManagement = { ...off, managerMode: true, status: "ready" };
function mockAccounts(agents = [agent], accounts = [off], bots = [b]) {
  vi.spyOn(client, "getBotManagement").mockResolvedValue({ accounts });
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots });
}
function mount(
  view: "list" | "configure" | "agents" = "configure",
  agents = [agent],
  accounts = [off],
  bots = [b],
) {
  mockAccounts(agents, accounts, bots);
  return render(
    createElement(Telegram, { id: view === "list" ? undefined : id, agentsTab: view === "agents" }),
  );
}
const click = (text: string) => fireEvent.click(screen.getByRole("button", { name: text }));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
test.each([true, false])("Telegram deep link survives reload on mobile=%s", async (mobile) => {
  history.replaceState(null, "", "/#/gateways/telegram/" + id);
  const close = vi.fn();
  render(
    createElement(AppSidebar, {
      mobile,
      open: true,
      close,
      home: vi.fn(),
      rail: false,
      toggleRef: { current: null },
    }),
  );
  const link = await screen.findByRole("link", { name: "Telegram" });
  expect(link.getAttribute("aria-current")).toBe("page");
  expect(link.getAttribute("href")).toBe("#/gateways/telegram");
  fireEvent.click(link);
  expect(close).toHaveBeenCalled();
});
test("the bot list links to the bot by username and shows connected agent names", async () => {
  mount("list");
  const table = within(await screen.findByRole("table", { name: "Telegram bots" }));
  expect(table.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
    "Bot",
    "Status",
    "Polling",
    "Management",
    "Agents",
  ]);
  const row = table.getByRole("row", { name: /@test_bot.*Developer/ });
  expect(row.textContent).not.toContain(b.identity.id);
  expect(row.textContent).not.toContain(agentId);
  expect(within(row).getByRole("link", { name: "@test_bot" }).getAttribute("href")).toBe(
    "#/gateways/telegram/" + id,
  );
});
test("bot tabs separate settings from connected agents across links, history and reload", async () => {
  const href = "#/gateways/telegram/" + id;
  history.replaceState(null, "", "/" + href);
  vi.spyOn(client, "watch").mockReturnValue(vi.fn());
  mockAccounts();
  const ui = render(createElement(Dashboard));
  const tabs = within(await screen.findByRole("navigation", { name: "Bot details" }));
  expect(tabs.getByRole("link", { name: "Configure", current: "page" }).getAttribute("href")).toBe(
    href,
  );
  const agents = tabs.getByRole("link", { name: "Agents" });
  expect(agents.getAttribute("href")).toBe(href + "?tab=agents");
  expect(screen.queryByText("Connected agents")).toBeNull();
  const remove = screen.getByRole("button", { name: "Remove bot" });
  expect(remove.closest("header")).toBeTruthy();
  expect(remove.getAttribute("title")).toBe("Remove bot");
  const actions = ["Change", "Enable management", "Check readiness"];
  for (const name of actions) expect(screen.getByRole("button", { name })).toBeTruthy();
  fireEvent.click(agents);
  await screen.findByText("Connected agents");
  expect(tabs.getByRole("link", { name: "Agents", current: "page" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "@test_bot" })).toBeTruthy();
  for (const name of actions) expect(screen.queryByRole("button", { name })).toBeNull();
  click("Remove bot");
  expect(screen.getByRole("dialog", { name: "Remove bot" })).toBeTruthy();
  click("Cancel");
  ui.unmount();
  render(createElement(Dashboard));
  expect((await screen.findByRole("link", { name: "Developer" })).getAttribute("href")).toBe(
    "#/agents/" + agentId + "?bot=" + id,
  );
  act(() => history.back());
  await screen.findByText("Bot readiness");
  expect(screen.queryByText("Connected agents")).toBeNull();
  act(() => history.forward());
  await screen.findByText("Connected agents");
  const trail = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
  expect(screen.getAllByRole("heading", { level: 1 })).toEqual([
    trail.getByRole("heading", { name: "Bot details" }),
  ]);
  fireEvent.click(trail.getByRole("link", { name: "Telegram" }));
  await screen.findByRole("table", { name: "Telegram bots" });
  expect(location.hash).toBe("#/gateways/telegram");
  expect(screen.queryByRole("navigation", { name: "Bot details" })).toBeNull();
});
test("keeps Configure usable when the agent list fails and allows retry on Agents", async () => {
  mockAccounts();
  vi.mocked(client.listAgents).mockRejectedValueOnce(Error());
  const ui = render(createElement(Telegram, { id }));
  await screen.findByText("Change");
  ui.rerender(createElement(Telegram, { id, agentsTab: true }));
  await screen.findByText("Could not load connected agents.");
  click("Retry");
  await screen.findByText("Developer");
});
test("creates a bot without any agents", async () => {
  mount("list", []);
  const create = vi.spyOn(client, "createBot").mockResolvedValue({ ...b, connectedAgentIds: [] });
  await screen.findByText("@test_bot");
  click("Add bot");
  expect(screen.queryByRole("combobox")).toBeNull();
  change("Bot token", "100:private");
  click("Verify and add");
  await waitFor(() => expect(create).toHaveBeenCalledExactlyOnceWith("100:private"));
});
test("clears credentials on rejected creation and rotation and confirms removal", async () => {
  const create = vi
    .spyOn(client, "createBot")
    .mockRejectedValue(new ManagementError("telegram_bot_exists", "Already added"));
  const ui = mount("list");
  await screen.findByText("@test_bot");
  click("Add bot");
  change("Bot token", "100:private");
  click("Verify and add");
  await screen.findByText("Already added");
  expect((screen.getByLabelText("Bot token") as HTMLInputElement).value).toBe("");
  expect(create).toHaveBeenCalledExactlyOnceWith("100:private");
  click("Cancel");
  ui.rerender(createElement(Telegram, { id }));
  const rotate = vi.spyOn(client, "editBot").mockRejectedValue(Error());
  click("Change");
  change("Bot token", "100:rotate");
  click("Verify and change");
  await waitFor(() => expect(rotate).toHaveBeenCalledOnce());
  expect((screen.getByLabelText("Bot token") as HTMLInputElement).value).toBe("");
  click("Cancel");
  const remove = vi.spyOn(client, "deleteBot").mockResolvedValue(undefined);
  click("Remove bot");
  expect(remove).not.toHaveBeenCalled();
  click("Confirm");
  await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith(id));
});
test("shows polling health without account activation or assignment previews", async () => {
  const read = vi.spyOn(client, "getAssignments");
  mount("agents");
  const idle = await screen.findByText("idle");
  expect(idle.closest("header")).toBeTruthy();
  expect(idle.classList.contains("whitespace-nowrap")).toBe(true);
  expect(screen.getByText(/Integrations tab to enable/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^(enable|disable)$/i })).toBeNull();
  for (const status of ["connecting", "polling", "error"] as const) {
    vi.mocked(client.listBots).mockResolvedValue({
      bots: [{ ...b, status, revision: 2 }],
    });
    fireEvent.focus(window);
    expect((await screen.findByText(status)).closest("header")).toBeTruthy();
  }
  expect(screen.queryByRole("button", { name: /^(enable|disable)$/i })).toBeNull();
  expect(read).not.toHaveBeenCalled();
});
test("readiness retries and rejects stale results", async () => {
  const result = {
    revision: 1,
    checkedAt: new Date().toISOString(),
    results: [
      {
        checkId: "polling",
        scope: "-5",
        status: "blocked" as const,
        message: "Remove the webhook.",
      },
    ],
  };
  vi.spyOn(client, "checkBot")
    .mockResolvedValueOnce({ ...result, revision: 0 })
    .mockResolvedValue(result);
  mount();
  await screen.findByText("Check readiness");
  click("Check readiness");
  await screen.findByText("Retry");
  click("Retry");
  expect(await screen.findByText("Remove the webhook.")).toBeTruthy();
});

test("links to both agent cards without any connection controls", async () => {
  const other = { ...agent, agentId: crypto.randomUUID(), name: "DevOps" };
  mount("agents", [agent, other]);
  vi.mocked(client.listBots).mockResolvedValue({
    bots: [{ ...b, connectedAgentIds: [agentId, other.agentId] }],
  });
  fireEvent.focus(window);
  for (const a of [agent, other]) {
    const link = await screen.findByRole("link", { name: a.name });
    expect(link.getAttribute("href")).toBe("#/agents/" + a.agentId + "?bot=" + id);
  }
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(
    screen.queryByRole("button", { name: /^Connect|^Settings|^Enable$|^Disable$|^Disconnect/ }),
  ).toBeNull();
  expect(screen.queryByText("Private chats")).toBeNull();
});
test("links to agent setup from the empty Agents tab", async () => {
  mount("agents", [], [off], [{ ...b, connectedAgentIds: [] }]);
  expect((await screen.findByRole("link", { name: "Choose an agent" })).getAttribute("href")).toBe(
    "#/agents",
  );
});
test("accepts a same-account rotation from Configure", async () => {
  mount();
  const edit = vi.spyOn(client, "editBot").mockResolvedValue(b);
  await screen.findByText("Change");
  click("Change");
  expect(screen.getByRole("dialog", { name: "Change token" })).toBeTruthy();
  change("Bot token", "100:new");
  click("Verify and change");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(edit).toHaveBeenCalledExactlyOnceWith(id, { revision: 1, token: "100:new" });
});

test("links to a retained connection without exposing the deleted agent ID", async () => {
  mount("agents", []);
  const link = await screen.findByRole("link", { name: /Deleted agent/ });
  expect(link.textContent).not.toContain(agentId);
  expect(link.getAttribute("href")).toBe("#/agents/" + agentId + "?bot=" + id);
  expect(screen.queryByText("Disconnect")).toBeNull();
});

const child = {
  ...b,
  botId: crypto.randomUUID(),
  identity: { ...b.identity, id: "200", usernames: ["child_bot"] },
  connectedAgentIds: [],
};
const linked = {
  ...off,
  botId: child.botId,
  managedBy: { managerBotId: id, userChanged: false, reportedUserId: "55" },
};
test("offers manual setup and explicitly retries management while ordinary polling stays idle", async () => {
  const ui = mount("list");
  await screen.findByText(/enable Bot Management Mode/);
  ui.rerender(createElement(Telegram, { id }));
  const mode = vi
    .spyOn(client, "setManagementMode")
    .mockRejectedValueOnce(new ManagementError("telegram_unavailable", "Check connectivity."))
    .mockResolvedValue(ready);
  click("Enable management");
  expect(mode).not.toHaveBeenCalled();
  vi.mocked(client.getBotManagement).mockResolvedValue({
    accounts: [{ ...off, status: "error", diagnostic: "Verify the token." }],
  });
  click("Confirm");
  await screen.findByText("Check connectivity.");
  click("Cancel");
  click("Retry management");
  vi.mocked(client.getBotManagement).mockResolvedValue({ accounts: [ready] });
  click("Confirm");
  await screen.findByText("ready");
  expect(screen.getByRole("heading", { name: "Bot Management Mode" })).toBeTruthy();
  expect(screen.getByText("idle")).toBeTruthy();
  expect(mode).toHaveBeenLastCalledWith(id, 1, true);
});
test("names the affected children before disabling or removing a manager", async () => {
  mount("configure", [agent], [ready, linked], [b, child]);
  await screen.findByText("@child_bot");
  for (const action of ["Disable management", "Remove bot"]) {
    click(action);
    expect(screen.getByRole("dialog").textContent).toContain("@child_bot");
    click("Cancel");
  }
});

const waiting: import("../resources").ManagedRequest = {
  botId: id,
  requestId: crypto.randomUUID(),
  revision: 1,
  username: "child_bot",
  name: "Child",
  state: "waiting",
  expiresAt: new Date(Date.now() + 300000).toISOString(),
  candidate: null,
  registeredBotId: null,
};
const matched: import("../resources").ManagedRequest = {
  ...waiting,
  state: "matched",
  candidate: {
    name: "Actual",
    username: "Child_Bot",
    telegramBotId: "200",
    creatorName: "Alex",
    creatorUserId: "55",
  },
};
test("creates a link through a chosen manager and reviews both observed identities after reconnect", async () => {
  const connect = vi.spyOn(client, "createConnection"),
    create = vi.spyOn(client, "createBot");
  mount("list", [agent], [{ ...ready, botId: child.botId }, ready], [child, b]);
  const start = vi.spyOn(client, "startManagedRequest").mockResolvedValue({
    ...waiting,
    creationUrl: "https://t.me/newbot/test_bot/child_bot?name=Child",
  });
  const read = vi.spyOn(client, "getManagedRequest").mockResolvedValue(waiting);
  const register = vi.spyOn(client, "confirmManagedRequest").mockRejectedValue(Error("lost"));
  await screen.findByText("@test_bot");
  click("Create managed bot");
  expect(screen.queryByLabelText("Bot token")).toBeNull();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Manager" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "@test_bot" }));
  change("Bot name", "Child");
  change("Bot username", "child_bot");
  expect(screen.getByText(/beyond capitalization/)).toBeTruthy();
  click("Get creation link");
  const link = await screen.findByRole("link", { name: /creation form/ });
  expect(link.getAttribute("href")).toContain("t.me/newbot/test_bot/child_bot");
  expect(start).toHaveBeenCalledWith(id, { revision: 1, name: "Child", username: "child_bot" });
  read.mockRejectedValue(Error());
  fireEvent.focus(window);
  await screen.findByText("Retry");
  read.mockResolvedValue(matched);
  click("Retry");
  await screen.findByText("Register bot");
  const text = screen.getByRole("dialog").textContent;
  for (const name of ["Actual", "@Child_Bot", "200", "Alex", "55"]) expect(text).toContain(name);
  read.mockResolvedValue({ ...waiting, state: "confirmed", registeredBotId: child.botId });
  click("Register bot");
  await screen.findByText("Continue");
  expect(register).toHaveBeenCalledExactlyOnceWith(id, waiting.requestId, {
    revision: 1,
    telegramBotId: "200",
    creatorUserId: "55",
  });
  click("Continue");
  await waitFor(() => expect(location.hash).toBe("#/gateways/telegram/" + child.botId));
  expect(create).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
});
test.each(["cancel", "expired", "stale"])(
  "resumes a live request and handles %s",
  async (cause) => {
    mount(
      "list",
      [agent],
      [{ ...ready, revision: cause === "stale" ? 2 : 1, requestIds: [waiting.requestId] }],
    );
    vi.spyOn(client, "getManagedRequest")
      .mockResolvedValueOnce(matched)
      .mockResolvedValue(cause === "expired" ? { ...waiting, state: "expired" } : matched);
    const cancel = vi.spyOn(client, "cancelManagedRequest").mockResolvedValue();
    fireEvent.click(await screen.findByRole("button", { name: /Open request for @child_bot/ }));
    if (cause === "expired") await screen.findByText(/Registration expired/);
    else if (cause === "stale")
      expect((await screen.findByText("Register bot")).hasAttribute("disabled")).toBe(true);
    else {
      fireEvent.click(await screen.findByText("Cancel request"));
      await screen.findByText(/Registration cancelled/);
      expect(cancel).toHaveBeenCalledWith(id, waiting.requestId);
    }
  },
);

test.each(["off", "connecting", "error", "ready"] as const)(
  "offers only rotation on a nested manager with parent %s",
  async (status) => {
    mockAccounts(
      [agent],
      [
        { ...ready, status, managerMode: status !== "off" },
        { ...linked, managerMode: true, status: "ready" },
      ],
      [b, child],
    );
    render(createElement(Telegram, { id: child.botId }));
    expect((await screen.findByText("Rotate token")).hasAttribute("disabled")).toBe(
      status !== "ready",
    );
    if (status !== "ready") expect(screen.getByText(/Restore the manager/)).toBeTruthy();
    expect(screen.queryByText(/^(Change|Recover token|Replace token)$/)).toBeNull();
    expect(screen.queryByLabelText("Bot token")).toBeNull();
    vi.mocked(client.getBotManagement).mockResolvedValue({
      accounts: [{ ...linked, managedBy: null }],
    });
    vi.mocked(client.listBots).mockResolvedValue({ bots: [child] });
    fireEvent(window, new Event("online"));
    await screen.findByText("Change");
    expect(screen.queryByText("Rotate token")).toBeNull();
  },
);

test.each(["failed", "missing", "stale"])(
  "withholds actions after a %s read and discards stale manual entry",
  async (kind) => {
    mount("configure", [agent], [ready]);
    fireEvent.click(await screen.findByText("Change"));
    change("Bot token", "100:discard");
    const read = vi.mocked(client.getBotManagement);
    if (kind === "failed") read.mockRejectedValueOnce(Error());
    else
      read.mockResolvedValueOnce({
        accounts: kind === "missing" ? [] : [{ ...ready, revision: 2 }],
      });
    fireEvent.focus(window);
    await screen.findByText("Retry");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("Change")).toBeNull();
    click("Retry");
    fireEvent.click(await screen.findByText("Change"));
    expect((screen.getByLabelText("Bot token") as HTMLInputElement).value).toBe("");
  },
);

test("keeps token registration available during a management outage", async () => {
  mockAccounts();
  vi.mocked(client.getBotManagement).mockRejectedValue(Error());
  render(createElement(Telegram));
  await screen.findByText("Retry");
  click("Add bot");
  expect(screen.getByLabelText("Bot token")).toBeTruthy();
});

test("discloses a manager's children independently from its account link across refreshes", async () => {
  mount("list", [agent], [linked, ready], [child, b]);
  const toggle = await screen.findByRole("button", { name: "Collapse @test_bot" });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([
    "@test_bot",
    "@child_bot",
  ]);
  expect(screen.getByText("Managed by @test_bot")).toBeTruthy();
  toggle.focus();
  fireEvent.keyDown(toggle, { key: "ArrowLeft" });
  expect(screen.queryByText("@child_bot")).toBeNull();
  vi.mocked(client.listBots).mockResolvedValue({
    bots: [b, { ...child, identity: { ...child.identity, usernames: ["updated_bot"] } }],
  });
  await act(async () => {
    fireEvent.focus(window);
  });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByText("@updated_bot")).toBeNull();
  fireEvent.keyDown(toggle, { key: "ArrowRight" });
  expect(screen.getByText("@updated_bot").getAttribute("href")).toBe(
    "#/gateways/telegram/" + child.botId,
  );
  expect(location.hash).toBe("");
  expect(document.activeElement).toBe(toggle);
});

test("keeps manual registration available with no bots", async () => {
  mount("list", [], [], []);
  await screen.findByText("No Telegram bots yet");
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByRole("button", { name: "Create managed bot" }).hasAttribute("disabled")).toBe(
    true,
  );
  click("Add bot");
  expect(screen.getByLabelText("Bot token")).toBeTruthy();
});

test.each(["failure", "missing link"])(
  "keeps accounts reachable during management %s and reunites the branch on retry",
  async (failure) => {
    mockAccounts([agent], [ready, linked], [b, child]);
    const read = vi.mocked(client.getBotManagement);
    if (failure === "failure") read.mockRejectedValueOnce(Error());
    else read.mockResolvedValueOnce({ accounts: [linked] });
    render(createElement(Telegram));
    await screen.findByText("Retry");
    expect(screen.getByRole("link", { name: "@child_bot" })).toBeTruthy();
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);
    click("Retry");
    await screen.findByRole("button", { name: "Collapse @test_bot" });
    expect(screen.queryByText("Unavailable")).toBeNull();
  },
);

function botRow(username: string) {
  return within(screen.getByRole("link", { name: "@" + username }).closest("tr")!);
}

test("separates management health from ordinary polling without running readiness checks", async () => {
  const check = vi.spyOn(client, "checkBot");
  mount("list", [agent], [ready, linked], [b, { ...child, status: "polling" }]);
  await screen.findByText("@child_bot");
  const manager = botRow("test_bot");
  expect(manager.getByText("Idle")).toBeTruthy();
  expect(manager.getByText("ready")).toBeTruthy();
  expect(botRow("child_bot").getByText("Ready")).toBeTruthy();
  vi.mocked(client.getBotManagement).mockResolvedValue({
    accounts: [{ ...ready, status: "error", diagnostic: "Check manager token." }, linked],
  });
  fireEvent.focus(window);
  await manager.findByText("Check manager token.");
  expect(manager.getByText("error")).toBeTruthy();
  expect(botRow("child_bot").getByText("Ready")).toBeTruthy();
  expect(botRow("child_bot").getByText("polling")).toBeTruthy();
  vi.mocked(client.getBotManagement).mockResolvedValue({ accounts: [off, linked] });
  vi.mocked(client.listBots).mockResolvedValue({ bots: [b, { ...child, status: "connecting" }] });
  fireEvent.focus(window);
  await manager.findByText("off");
  expect(botRow("child_bot").getByText("Connecting")).toBeTruthy();
  expect(check).not.toHaveBeenCalled();
});

test("counts distinct hidden descendants and preserves overlapping reasons and polling state", async () => {
  const grandchild = {
    ...child,
    botId: crypto.randomUUID(),
    identity: { ...child.identity, usernames: ["ops_bot"] },
  };
  const team = { ...ready, botId: child.botId, managedBy: linked.managedBy };
  const ops = {
    ...off,
    botId: grandchild.botId,
    managedBy: { ...linked.managedBy, managerBotId: child.botId, userChanged: true },
  };
  const diagnostic = "Token synchronization failed. Check the manager and rotate the token.";
  mount("list", [], [ready, team, ops], [b, child, { ...grandchild, status: "error", diagnostic }]);
  await screen.findByText("@ops_bot");
  const row = botRow("ops_bot");
  for (const label of ["Review connections", diagnostic, "Not ready", "error"])
    expect(row.getByText(label)).toBeTruthy();
  click("Collapse @child_bot");
  expect(botRow("child_bot").getByText("1 needs attention")).toBeTruthy();
  click("Collapse @test_bot");
  expect(botRow("test_bot").getByText("1 needs attention")).toBeTruthy();
  vi.mocked(client.listBots).mockResolvedValue({
    bots: [b, { ...child, status: "error", diagnostic: "Stop the other reader." }, grandchild],
  });
  fireEvent.focus(window);
  await screen.findByText("2 need attention");
  click("Expand @test_bot");
  expect(botRow("child_bot").getByText("Stop the other reader.")).toBeTruthy();
  expect(botRow("child_bot").getByText("Not ready")).toBeTruthy();
  expect(screen.queryByText("@ops_bot")).toBeNull();
  click("Expand @child_bot");
  expect(botRow("ops_bot").getByText("idle")).toBeTruthy();
  expect(screen.queryByText("Token recovery")).toBeNull();
  expect(botRow("ops_bot").getByText("Review connections")).toBeTruthy();
  expect(botRow("ops_bot").queryByText("Idle")).toBeNull();
});

const otherRequest = { ...waiting, username: "other_bot", requestId: crypto.randomUUID() };
const openManager = { ...ready, requestIds: [waiting.requestId, otherRequest.requestId] };

test("updates a single pending request under a collapsed manager and resumes by identity", async () => {
  const read = vi
    .spyOn(client, "getManagedRequest")
    .mockImplementation(async (_, requestId) =>
      requestId === waiting.requestId ? waiting : otherRequest,
    );
  const confirm = vi.spyOn(client, "confirmManagedRequest");
  mount("list", [], [openManager], [b]);
  await screen.findByText("@other_bot");
  expect(screen.getAllByText("Waiting for Telegram")).toHaveLength(2);
  expect(screen.queryByText(/Review request 1/)).toBeNull();
  click("Collapse @test_bot");
  expect(screen.queryByText(/needs attention/)).toBeNull();
  read.mockImplementation(async (_, requestId) =>
    requestId === waiting.requestId ? matched : otherRequest,
  );
  vi.mocked(client.getBotManagement).mockResolvedValue({ accounts: [openManager] });
  fireEvent(window, new Event("online"));
  await screen.findByText("1 needs attention");
  click("Expand @test_bot");
  expect(screen.getByText("Review registration")).toBeTruthy();
  expect(screen.getByText("Waiting for Telegram")).toBeTruthy();
  click("Open request for @child_bot under @test_bot");
  await screen.findByText("Register bot");
  expect(screen.getByRole("dialog").textContent).toContain("Alex");
  expect(read).toHaveBeenLastCalledWith(id, waiting.requestId);
  expect(confirm).not.toHaveBeenCalled();
});

test("retries an unavailable request independently and ignores superseded reads", async () => {
  let finish!: (value: typeof waiting) => void;
  const delayed = new Promise<typeof waiting>((resolve) => {
    finish = resolve;
  });
  const read = vi
    .spyOn(client, "getManagedRequest")
    .mockReturnValueOnce(delayed)
    .mockResolvedValueOnce(otherRequest)
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(otherRequest)
    .mockImplementation(async (_, requestId) =>
      requestId === waiting.requestId ? matched : otherRequest,
    );
  mount("list", [], [openManager], [b]);
  await screen.findByText("@other_bot");
  expect(screen.getByText("Loading request…")).toBeTruthy();
  vi.mocked(client.getBotManagement).mockResolvedValue({ accounts: [openManager] });
  fireEvent.focus(window);
  await screen.findByText("Unavailable");
  expect(screen.getByText("@other_bot")).toBeTruthy();
  click("Retry");
  await screen.findByText("Review registration");
  await act(async () => finish(waiting));
  expect(screen.getByText("Review registration")).toBeTruthy();
  expect(read).toHaveBeenCalledWith(id, otherRequest.requestId);
});

test.each(["cancelled", "expired", "invalidated"] as const)(
  "removes a %s request and reconciles a concurrent confirmation once",
  async (state) => {
    const read = vi
      .spyOn(client, "getManagedRequest")
      .mockImplementation(async (_, requestId) =>
        requestId === waiting.requestId ? matched : otherRequest,
      );
    mount("list", [], [openManager], [b]);
    await screen.findByText("Review registration");
    read.mockImplementation(async (_, requestId) =>
      requestId === waiting.requestId
        ? { ...waiting, state: "confirmed", registeredBotId: child.botId }
        : { ...otherRequest, state },
    );
    vi.mocked(client.getBotManagement)
      .mockResolvedValueOnce({ accounts: [openManager] })
      .mockResolvedValue({ accounts: [ready, linked] });
    vi.mocked(client.listBots)
      .mockResolvedValueOnce({ bots: [b] })
      .mockResolvedValue({ bots: [b, child] });
    fireEvent(window, new Event("online"));
    await screen.findByRole("link", { name: "@child_bot" });
    expect(screen.queryByText("@other_bot")).toBeNull();
    expect(screen.getAllByText("@child_bot")).toHaveLength(1);
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getByText("Managed by @test_bot")).toBeTruthy();
  },
);

test("confirms once, reports a lost response and requires a fresh rotation from Configure", async () => {
  mockAccounts([agent], [ready, linked], [b, child]);
  const rotate = vi.spyOn(client, "rotateManagedToken");
  let reject!: (error: Error) => void;
  rotate
    .mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    )
    .mockResolvedValue(child);
  render(createElement(Telegram, { id: child.botId }));
  fireEvent.click(await screen.findByText("Rotate token"));
  const dialog = screen.getByRole("dialog");
  expect(dialog.textContent).toContain("@child_bot");
  expect(dialog.textContent).toContain("Other clients using it will lose access");
  click("Cancel");
  expect(rotate).not.toHaveBeenCalled();
  click("Rotate token");
  const button = screen.getByText("Confirm");
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(rotate).toHaveBeenCalledExactlyOnceWith(child.botId, 1, 1));
  expect(screen.getByText("Rotating…").hasAttribute("disabled")).toBe(true);
  vi.mocked(client.getBotManagement).mockResolvedValue({
    accounts: [
      { ...ready, revision: 3 },
      { ...linked, revision: 2 },
    ],
  });
  vi.mocked(client.listBots).mockResolvedValue({
    bots: [
      { ...b, revision: 3 },
      { ...child, revision: 2, status: "polling" },
    ],
  });
  reject(Error("lost"));
  await screen.findByText(/Rotation unconfirmed.*revoke the current token/);
  await screen.findByText("polling");
  expect(rotate).toHaveBeenCalledOnce();
  expect(screen.queryByText(/rotation successful|recover token/i)).toBeNull();
  click("Rotate token");
  click("Confirm");
  await waitFor(() => expect(rotate).toHaveBeenLastCalledWith(child.botId, 2, 3));
  await waitFor(() => expect(screen.queryByText(/Rotation unconfirmed/)).toBeNull());
  expect(rotate).toHaveBeenCalledTimes(2);
});

test.each(["parent", "link", "read"])("discards confirmation after a changed %s", async (kind) => {
  mockAccounts([agent], [ready, linked], [b, child]);
  const rotate = vi.spyOn(client, "rotateManagedToken");
  render(createElement(Telegram, { id: child.botId }));
  fireEvent.click(await screen.findByText("Rotate token"));
  const read = vi.mocked(client.getBotManagement);
  if (kind === "read") read.mockRejectedValueOnce(Error());
  else
    read.mockResolvedValueOnce({
      accounts:
        kind === "link"
          ? [ready, { ...linked, managedBy: null }]
          : [{ ...ready, revision: 2 }, linked],
    });
  click("Confirm");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(rotate).not.toHaveBeenCalled();
});

test("keeps uncertainty visible when the post-rotation account refresh also fails", async () => {
  mockAccounts([agent], [ready, linked], [b, child]);
  vi.spyOn(client, "rotateManagedToken").mockImplementation(async () => {
    vi.mocked(client.listBots).mockRejectedValueOnce(Error());
    throw Error("offline");
  });
  render(createElement(Telegram, { id: child.botId }));
  fireEvent.click(await screen.findByText("Rotate token"));
  click("Confirm");
  await screen.findByText("Could not load Telegram accounts.");
  expect(screen.getByText(/Rotation unconfirmed for @child_bot/)).toBeTruthy();
  click("Retry");
  await screen.findByText("Rotate token");
  expect(screen.getByText(/Rotation unconfirmed for @child_bot/)).toBeTruthy();
});
