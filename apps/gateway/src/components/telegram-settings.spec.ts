// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { SettingsEditor } from "./telegram-settings";
import { defaults, type Bot, settings, claims } from "../telegram/policy";
import { client, ManagementError } from "../client";
import type { Agent } from "../resources";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const bot: Bot = {
  botId: crypto.randomUUID(),
  enabled: false,
  identity: {
    id: "100",
    usernames: ["test_bot"],
    privacy: true,
    privateTopics: false,
    canJoin: true,
  },
  connections: [{ agentId: crypto.randomUUID(), enabled: false, settings: defaults() }],
  revision: 1,
  status: "disabled",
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
const change = (key: string, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: key }), { target: { value } });
const click = (text: string) => fireEvent.click(screen.getByText(text));
const picker = (name: string, index = 0) => screen.getAllByRole("combobox", { name })[index];
async function choose(label: string, name: string | RegExp, index = 0) {
  const trigger = picker(label, index);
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
  expect(screen.getAllByText(/Decisions can always/).length).toBeGreaterThan(0);
  change("Allowed users", "1,2");
  click("Enable private chats");
  click("Add group");
  change("Group ID", "-10");
  await choose("While agent is busy", "Queue", 2);
  await choose("Allowed users", "Everyone");
  await choose("Respond to", "All messages");
  click("Add topic");
  click("General");
  await choose("Allowed users", "Selected users", 1);
  await choose("While agent is busy", "Steer", 3);
  await choose("Who can steer", "Everyone with access", 1);
  await choose("Steer on", "Any accepted message", 1);
  expect(screen.getByText(/Default audience for selected topics · Everyone/)).toBeTruthy();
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
  expect(screen.getByText(/Unavailable/).textContent).toContain(bot.connections[0].agentId);
  expect(screen.queryByRole("combobox", { name: "Default agent" })).toBeNull();
  await choose("While agent is busy", "Queue", 1);
  await choose("While agent is busy", "Inherit · connection · Steer", 1);
  await choose("While agent is busy", "Queue");
  expect(picker("While agent is busy", 1).textContent).toBe("Inherit · connection · Queue");
  click("Add group");
  change("Group ID", "-10");
  await choose("Topic scope", "All topics");
  expect(screen.queryByRole("combobox", { name: "Agent" })).toBeNull();
  click("Add topic");
  click("General");
  await choose("Respond to", "All messages", 1);
  await choose("Respond to", "Inherit · group · Mentions and replies", 1);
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
  expect(screen.getByText(/Reserved exception/).textContent).toContain(source.agentId);
  click("Add topic");
  click("General");
  click("Review move");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/is reserved by/).textContent).toContain("Developer");
  expect(dialog.getByText(/is reserved by/).textContent).toContain("Everyone");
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
  change("Allowed users", "12");
  click("Save settings");
  expect((await screen.findByRole("alert")).textContent).toContain(ownerId);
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
  change("Allowed users", "99");
  expect(screen.getByText("Save settings").hasAttribute("disabled")).toBe(true);
  expect(edit).not.toHaveBeenCalled();
});

test("an account refresh cannot give a draft based on older settings a newer revision", () => {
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
  change("Allowed users", "99");
  ui.rerender(view(2));
  expect(screen.getByText("Save settings").hasAttribute("disabled")).toBe(true);
  click("Save settings");
  expect(edit).not.toHaveBeenCalled();
});
