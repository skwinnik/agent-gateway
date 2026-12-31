// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { SettingsEditor } from "./telegram-settings";
import { defaults, type Bot, settings } from "../telegram/policy";
import { client } from "../client";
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
  settings: defaults(crypto.randomUUID()),
  revision: 1,
  status: "disabled",
  diagnostic: null,
};
const view = (revision = 1) =>
  createElement(SettingsEditor, { bot: { ...bot, revision }, agents: [], reload: vi.fn() });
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
  const edit = vi.spyOn(client, "editBot").mockResolvedValue(bot);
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
  expect(screen.getByText(/Everyone in this location/)).toBeTruthy();
  click("Save settings");
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  const saved = settings.parse(edit.mock.calls[0][1].settings);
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
  const edit = vi.spyOn(client, "editBot").mockResolvedValue(bot);
  render(createElement(SettingsEditor, { bot, agents: [agent], reload: vi.fn() }));
  expect(picker("Default agent").textContent).toBe("Unavailable · " + bot.settings.agentId);
  await choose("Default agent", /Developer/);
  await choose("While agent is busy", "Queue", 1);
  await choose("While agent is busy", "Inherit · bot · Steer", 1);
  await choose("While agent is busy", "Queue");
  expect(picker("While agent is busy", 1).textContent).toBe("Inherit · bot · Queue");
  click("Add group");
  change("Group ID", "-10");
  await choose("Topic scope", "All topics");
  await choose("Agent", /^Developer/);
  await choose("Agent", /^Inherit · bot · Developer/);
  click("Add topic");
  click("General");
  await choose("Respond to", "All messages", 1);
  await choose("Respond to", "Inherit · group · Mentions and replies", 1);
  click("Save settings");
  await waitFor(() => expect(edit).toHaveBeenCalledOnce());
  const saved = settings.parse(edit.mock.calls[0][1].settings);
  expect(saved.agentId).toBe(agent.agentId);
  expect(saved.private.busy).toBeUndefined();
  expect(saved.groups[0].agentId).toBeUndefined();
  expect(saved.groups[0].topicScope).toBe("all");
  expect(saved.groups[0].topics[0].response).toBeUndefined();
});
test("rejects empty triggers and stale drafts", async () => {
  const edit = vi.spyOn(client, "editBot");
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
