// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { SettingsEditor } from "./telegram-settings";
import { defaults, type Bot, settings, claims } from "../telegram/policy";
import { client, ManagementError } from "../client";
import type { Agent } from "../resources";
const savedDirectory = {
  users: ["1", "2", "12", "99"].map((userId) => ({ userId, name: "Anna" })),
  groups: ["-10", "-5"].map((chatId, i) => ({
    chatId,
    name: i ? "Team" : "Work",
    topics: [
      { topicId: "general", name: "General" },
      { topicId: "8", name: i ? "Builds" : "Production" },
    ],
  })),
};
beforeEach(() => {
  vi.spyOn(client, "getDirectory").mockResolvedValue(savedDirectory);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const bot: Bot = {
  botId: crypto.randomUUID(),
  identity: {
    id: "100",
    usernames: ["test_bot"],
    privacy: true,
    privateTopics: false,
    canJoin: true,
  },
  connections: [{ agentId: crypto.randomUUID(), enabled: false, settings: defaults() }],
  revision: 1,
  status: "idle",
  diagnostic: null,
};
const { connections, ...fields } = bot;
const account = { ...fields, connectedAgentIds: connections.map((c) => c.agentId) };
const summary = { botId: bot.botId, revision: 1, assignments: connections.flatMap(claims) };
const pair = { ...connections[0], botId: bot.botId, revision: 1 };
const view = (revision = 1) =>
  createElement(SettingsEditor, {
    connection: { ...pair, revision },
    summary: { ...summary, revision },
    bot: { ...account, revision },
    agents: [],
    reload: vi.fn(),
  });
const click = (text: string) => fireEvent.click(screen.getByText(text));
const picker = (name: string, index = 0) => screen.getAllByRole("combobox", { name })[index];
async function choose(label: string, name: string | RegExp, index = 0) {
  const trigger = picker(label, index);
  await waitFor(() => expect(client.getDirectory).toHaveBeenCalled());
  await waitFor(() => expect(trigger.hasAttribute("disabled")).toBe(false));
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  const list = within(await screen.findByRole("listbox"));
  fireEvent.click(list.getByRole("option", { name }));
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
}
test.each([
  ["everyone", "Everyone with access"],
  ["author", "Request author only"],
  ["selected", "Selected users"],
  ["nobody", "Nobody"],
])("edits effective access, overrides and %s approval", async (kind, label) => {
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
  render(view());
  expect(screen.getByText(/Privacy mode/)).toBeTruthy();
  await choose("Who can approve in Telegram", label);
  expect(screen.queryByText(/Decisions can always/)).toBeNull();
  await choose("Private users", "Anna (1)");
  await choose("Private users", "Anna (2)");
  click("Enable private chats");
  await choose("Choose group", "Work");
  await choose("While agent is busy", "Queue", 2);
  await choose("Allowed users", "Everyone");
  await choose("Respond to", "All messages");
  await choose("Choose topic", "General");
  await choose("Allowed users", "Selected users", 1);
  await choose("While agent is busy", "Steer", 3);
  await choose("Who can steer", "Everyone with access", 1);
  await choose("Steer on", "Any accepted message", 1);
  expect(
    screen.getByText("Default audience for selected topics").parentElement?.textContent,
  ).toContain("Everyone");
  expect(screen.getAllByRole("combobox", { name: "Who can approve in Telegram" })).toHaveLength(4);
  expect(screen.queryAllByText(/persistent choices/)).toHaveLength(kind === "everyone" ? 4 : 0);
  expect(screen.queryByText(/management API/)).toBeNull();
  click("Save settings");
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  const [agentId, botId, editBody] = edit.mock.calls[0];
  expect([agentId, botId]).toEqual([pair.agentId, bot.botId]);
  const saved = settings.parse(editBody.settings);
  expect(saved.whoCanApprove.kind).toBe(kind);
  expect(saved.private.users).toEqual(["1", "2"]);
  expect(saved.groups[0].topics[0]).toMatchObject({
    topicId: "general",
    audience: { kind: "selected", users: [] },
    steering: { who: "everyone", triggers: "any" },
  });
});
test("keeps unavailable agents visible and restores inheritance after explicit overrides", async () => {
  const agent = { agentId: crypto.randomUUID(), name: "Developer", available: true } as Agent;
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
  render(
    createElement(SettingsEditor, {
      connection: pair,
      summary,
      bot: account,
      agents: [agent],
      reload: vi.fn(),
    }),
  );
  expect(screen.getByText("Deleted agent")).toBeTruthy();
  expect(screen.getByText("Unavailable")).toBeTruthy();
  expect(screen.queryByText(new RegExp(pair.agentId))).toBeNull();
  expect(picker("Who can approve in Telegram", 1).textContent).toBe(
    "Inherit: Everyone with access",
  );
  expect(screen.queryByRole("combobox", { name: "Default agent" })).toBeNull();
  await choose("While agent is busy", "Queue", 1);
  await choose("While agent is busy", "Inherit: Steer", 1);
  await choose("While agent is busy", "Queue");
  expect(picker("While agent is busy", 1).textContent).toBe("Inherit: Queue");
  await choose("Choose group", "Work");
  await choose("Topic scope", "All topics");
  expect(screen.queryByRole("combobox", { name: "Agent" })).toBeNull();
  await choose("Choose topic", "General");
  await choose("Respond to", "All messages", 1);
  await choose("Respond to", "Inherit: Mentions and replies", 1);
  click("Save settings");
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  const [agentId, botId, editBody] = edit.mock.calls[0];
  expect([agentId, botId]).toEqual([pair.agentId, bot.botId]);
  const saved = settings.parse(editBody.settings);
  expect(saved).not.toHaveProperty("agentId");
  expect(saved.private.busy).toBeUndefined();
  expect(saved.groups[0]).not.toHaveProperty("agentId");
  expect(saved.groups[0].topicScope).toBe("all");
  expect(saved.groups[0].topics[0].response).toBeUndefined();
});
test("rejects empty triggers and stale drafts", async () => {
  const edit = vi.spyOn(client, "editConnection");
  const ui = render(view());
  click("Mention this bot");
  click("Reply to original request");
  click("Save settings");
  expect(screen.getByRole("alert").textContent).toContain("trigger");
  ui.rerender(view(2));
  expect(screen.getByRole("alert").textContent).toContain("changed");
  click("Save settings");
  expect(edit).not.toHaveBeenCalled();
});

function shared() {
  const source = {
    ...bot.connections[0],
    agentId: crypto.randomUUID(),
    settings: {
      ...defaults(),
      groups: [
        {
          chatId: "-5",
          topicScope: "selected" as const,
          topics: [{ topicId: "general" }],
          response: "addressed" as const,
          audience: { kind: "selected" as const, users: ["10"] },
        },
      ],
    },
  };
  const target = {
    ...bot.connections[0],
    enabled: true,
    settings: {
      ...defaults(),
      groups: [
        {
          ...source.settings.groups[0],
          topicScope: "all" as const,
          topics: [],
          audience: { kind: "everyone" as const },
        },
      ],
    },
  };
  const agents = [{ agentId: target.agentId, name: "Developer", available: true } as Agent];
  const saved = { ...bot, connections: [target, source] };
  return {
    source,
    target,
    view: (connection: (typeof bot.connections)[number]) =>
      createElement(SettingsEditor, {
        bot: account,
        connection: { ...connection, botId: bot.botId, revision: 1 },
        summary: { ...summary, assignments: saved.connections.flatMap(claims) },
        agents,
        reload: vi.fn(),
      }),
  };
}
test("previews a disabled unavailable owner and submits one confirmed move", async () => {
  const { source, target, view } = shared();
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
  render(view(target));
  expect(screen.getByText("Reserved exception").closest("section")?.textContent).toContain(
    "Deleted agent",
  );
  expect(screen.getByText("Reserved exception").closest("section")?.textContent).not.toContain(
    source.agentId,
  );
  await choose("Choose topic", "General");
  click("Review move");
  const dialog = within(screen.getByRole("dialog"));
  const before = dialog.getByRole("region", { name: "Before" });
  expect(before.textContent).toMatch(
    /Deleted agent.*Unavailable.*Disabled.*Unknown user.*Reserved/,
  );
  const after = dialog.getByRole("region", { name: "After" });
  expect(after.textContent).toMatch(/Developer.*Enabled.*Everyone/);
  click("Cancel");
  expect(edit).not.toHaveBeenCalled();
  click("Review move");
  click("Confirm move");
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  expect(edit).toHaveBeenCalledExactlyOnceWith(target.agentId, bot.botId, {
    revision: 1,
    settings: {
      ...target.settings,
      groups: [{ ...target.settings.groups[0], topics: [{ topicId: "general" }] }],
    },
    moves: [{ kind: "topic", fromAgentId: source.agentId, chatId: "-5", topicId: "general" }],
  });
});
test.each(["Remove group", "Remove topic"])(
  "shows the successor and audience for %s",
  async (action) => {
    const { source, view } = shared();
    const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
    render(view(source));
    click(action);
    click("Review release");
    expect(screen.getByRole("dialog").textContent).toMatch(/General.*Developer.*Everyone/);
    click("Cancel");
    expect(edit).not.toHaveBeenCalled();
    click("Review release");
    click("Confirm release");
    await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  },
);
test("requires reload after a server conflict and never resubmits the draft", async () => {
  const ownerId = crypto.randomUUID();
  const edit = vi.spyOn(client, "editConnection").mockRejectedValue(
    new ManagementError("telegram_assignment_conflict", "Collision", {
      kind: "private",
      userId: "12",
      ownerId,
      agentId: bot.connections[0].agentId,
    }),
  );
  render(view());
  await choose("Private users", "Anna (3)");
  click("Save settings");
  const warning = await screen.findByRole("alert");
  expect(warning.textContent).toMatch(/Anna \(3\).*Reserved by Deleted agent/);
  expect(warning.textContent).not.toContain(ownerId);
  click("Save settings");
  click("Discard edits");
  expect(edit).toHaveBeenCalledOnce();
});

test("blocks a mismatched assignment revision even before a draft is created", async () => {
  const edit = vi.spyOn(client, "editConnection");
  render(
    createElement(SettingsEditor, {
      bot: account,
      connection: pair,
      summary: { ...summary, revision: 2 },
      agents: [],
      reload: vi.fn(),
    }),
  );
  expect(screen.getByText("Reload assignments")).toBeTruthy();
  await choose("Private users", "Anna (4)");
  expect(screen.getByText("Save settings").hasAttribute("disabled")).toBe(true);
  expect(edit).not.toHaveBeenCalled();
});

test("an account refresh cannot give a draft based on older settings a newer revision", async () => {
  const edit = vi.spyOn(client, "editConnection");
  const ui = render(
    createElement(SettingsEditor, {
      bot: { ...account, revision: 2 },
      connection: pair,
      summary: { ...summary, revision: 2 },
      agents: [],
      reload: vi.fn(),
    }),
  );
  await choose("Private users", "Anna (4)");
  ui.rerender(view(2));
  expect(screen.getByText("Save settings").hasAttribute("disabled")).toBe(true);
  click("Save settings");
  expect(edit).not.toHaveBeenCalled();
});

test("selects named users independently in private and reviewer lists, preserving unknown IDs", async () => {
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
  const settings = defaults();
  settings.private.users = ["74"];
  render(
    createElement(SettingsEditor, {
      bot: account,
      connection: { ...pair, settings },
      summary,
      agents: [],
      reload: vi.fn(),
    }),
  );
  await choose("Private users", "Anna (1)");
  expect(screen.getByText("Unknown user")).toBeTruthy();
  expect(screen.getByText("Anna (1)")).toBeTruthy();
  expect(screen.queryByText("74")).toBeNull();
  const trigger = picker("Private users");
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  const list = within(await screen.findByRole("listbox"));
  expect(list.queryByRole("option", { name: "Anna (1)" })).toBeNull();
  fireEvent.click(list.getByRole("option", { name: "Anna (2)" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove user Anna (1)" }));
  await choose("Who can approve in Telegram", "Selected users");
  await choose("Selected approvers", "Anna (2)");
  await choose("Who can approve in Telegram", "Selected users", 1);
  await choose("Selected approvers", "Anna (1)", 1);
  click("Save settings");
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  expect(edit.mock.calls[0][2].settings).toMatchObject({
    private: { users: ["74", "2"], whoCanApprove: { kind: "selected", users: ["1"] } },
    whoCanApprove: { kind: "selected", users: ["2"] },
  });
});
test("selects group and topic audiences and reviewers independently", async () => {
  const { source, view } = shared();
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
  render(view(source));
  await choose("Audience members", "Anna (1)");
  await choose("Allowed users", "Selected users", 1);
  await choose("Audience members", "Anna (2)", 1);
  await choose("Who can approve in Telegram", "Selected users", 2);
  await choose("Selected approvers", "Anna (1)");
  await choose("Who can approve in Telegram", "Selected users", 3);
  await choose("Selected approvers", "Anna (2)", 1);
  click("Save settings");
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  expect(edit.mock.calls[0][2].settings?.groups[0]).toMatchObject({
    audience: { users: ["10", "1"] },
    whoCanApprove: { users: ["1"] },
    topics: [{ audience: { users: ["2"] }, whoCanApprove: { users: ["2"] } }],
  });
});

test("limits topics to the current group and resets overrides when replacing that group", async () => {
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
  render(view());
  await choose("Choose group", "Work");
  expect(screen.queryByRole("textbox")).toBeNull();
  await choose("Choose topic", "Production");
  await choose("Respond to", "All messages", 1);
  await choose("Group", "Team");
  expect(screen.queryByText("Production")).toBeNull();
  fireEvent.pointerDown(picker("Choose topic"), { button: 0, pointerType: "mouse" });
  const list = within(await screen.findByRole("listbox"));
  expect(list.queryByRole("option", { name: /Production/ })).toBeNull();
  fireEvent.click(list.getByRole("option", { name: "Builds" }));
  click("Save settings");
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  expect(edit.mock.calls[0][2].settings?.groups).toEqual([
    {
      chatId: "-5",
      topicScope: "selected",
      topics: [{ topicId: "8" }],
      audience: { kind: "selected", users: [] },
      response: "addressed",
    },
  ]);
});
test("keeps an existing group and topic outside the directory without importing them", async () => {
  vi.mocked(client.getDirectory).mockResolvedValue({ users: [], groups: [] });
  const { source, view } = shared();
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
  render(view(source));
  expect(picker("Group").textContent).toBe("Unknown group");
  expect(screen.getByText("General")).toBeTruthy();
  click("Enable private chats");
  click("Save settings");
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  expect(edit.mock.calls[0][2].settings?.groups).toEqual(source.settings.groups);
});

test("discards a draft after adding a user but keeps the directory choice", async () => {
  const entry = { kind: "user" as const, userId: "41", name: "Robin" };
  const d = {
    id: crypto.randomUUID(),
    botId: bot.botId,
    kind: entry.kind,
    chatId: null,
    revision: 1,
    command: "/connect invite",
    state: "waiting" as const,
    candidate: null,
    expires: Date.now() + 300000,
  };
  vi.mocked(client.getDirectory).mockResolvedValue({ users: [], groups: [] });
  vi.spyOn(client, "startDirectoryDiscovery").mockResolvedValue(d);
  vi.spyOn(client, "getDirectoryDiscovery").mockResolvedValue({
    ...d,
    state: "matched",
    candidate: entry,
  });
  vi.spyOn(client, "confirmDirectoryDiscovery").mockImplementation(async () => {
    vi.mocked(client.getDirectory).mockResolvedValue({
      users: [{ name: "Robin", userId: "41" }],
      groups: [],
    });
    return entry;
  });
  const edit = vi.spyOn(client, "editConnection");
  render(view());
  await choose("Private users", "Add user");
  await screen.findByText(d.command);
  click("Check for match");
  fireEvent.click(await screen.findByText("Save user"));
  await screen.findByText("Robin");
  click("Discard edits");
  expect(screen.queryByText("Robin")).toBeNull();
  await choose("Private users", "Robin");
  expect(screen.getByText("Robin")).toBeTruthy();
  expect(edit).not.toHaveBeenCalled();
});
test("a new bot revision cancels an outstanding command and ignores its late response", async () => {
  const d = {
    id: crypto.randomUUID(),
    botId: bot.botId,
    kind: "user" as const,
    chatId: null,
    revision: 1,
    command: "/connect stale",
    state: "waiting" as const,
    candidate: null,
    expires: Date.now() + 300000,
  };
  let finish!: (v: typeof d) => void;
  vi.spyOn(client, "startDirectoryDiscovery").mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const cancel = vi.spyOn(client, "cancelDirectoryDiscovery").mockResolvedValue();
  const ui = render(view());
  await choose("Private users", "Add user");
  await screen.findByText("Working…");
  ui.rerender(view(2));
  finish(d);
  await waitFor(() => expect(cancel).toHaveBeenCalledWith(bot.botId, d.id));
  expect(screen.queryByText(d.command)).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test.each([false, true])("reviews Pavel once per scope, with mixed releases %s", async (mixed) => {
  vi.mocked(client.getDirectory).mockResolvedValue({
    ...savedDirectory,
    users: [{ name: "Pavel", userId: "1" }],
  });
  const ownerId = crypto.randomUUID();
  const saved = { ...defaults(), private: { enabled: true, users: ["1"] } };
  const target = {
    ...pair,
    enabled: true,
    settings: {
      ...defaults(),
      private: { enabled: true, users: [] },
      groups: mixed
        ? [
            {
              chatId: "-5",
              topicScope: "all" as const,
              topics: [{ topicId: "general" }, { topicId: "8" }],
              response: "addressed" as const,
              audience: { kind: "selected" as const, users: [] },
            },
          ]
        : [],
    },
  };
  const owner = { agentId: ownerId, enabled: true, settings: saved };
  const agents = [
    { agentId: ownerId, name: "Agent", available: true },
    { agentId: pair.agentId, name: mixed ? "Agent" : "Gateway Coder", available: true },
  ] as Agent[];
  const edit = vi.spyOn(client, "editConnection").mockResolvedValue(pair);
  render(
    createElement(SettingsEditor, {
      connection: target,
      bot: { ...account, connectedAgentIds: [ownerId, pair.agentId] },
      summary: { ...summary, assignments: [...claims(owner), ...claims(target)] },
      agents,
      reload: vi.fn(),
    }),
  );
  await choose("Private users", "Pavel");
  if (mixed) click("Remove group");
  const preview = screen.getByRole("heading", { name: "Private user Pavel" }).closest("section")!;
  click("Review move");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("@test_bot")).toBeTruthy();
  expect(
    dialog.getByRole("heading", { name: "Private user Pavel" }).closest("section")!.textContent,
  ).toBe(preview.textContent);
  const before = dialog.getAllByRole("region", { name: "Before" })[0];
  const after = dialog.getAllByRole("region", { name: "After" })[0];
  expect(before.textContent).toContain(mixed ? "Agent (1)" : "Agent");
  expect(after.textContent).toContain(mixed ? "Agent (2)" : "Gateway Coder");
  expect(after.textContent).toMatch(/ConnectionEnabledPrivate chatsEnabled/);
  expect(after.textContent).not.toContain("Pavel");
  expect(dialog.queryAllByText("No access")).toHaveLength(mixed ? 2 : 0);
  expect(dialog.getByRole("alert").textContent).toContain("new conversation");
  click("Cancel");
  expect(edit).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Remove user Pavel" })).toBeTruthy();
  click("Review move");
  click("Confirm move");
  await waitFor(() =>
    expect(edit).toHaveBeenCalledExactlyOnceWith(pair.agentId, bot.botId, {
      revision: 1,
      settings: saved,
      moves: [{ kind: "private", userId: "1", fromAgentId: ownerId }],
    }),
  );
});
