// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { SettingsEditor } from "./telegram-settings";
import { defaults, type Bot, settings } from "../telegram/policy";
import { client } from "../client";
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
const change = (key: string, value: string, index = 0) =>
  fireEvent.change(screen.getAllByLabelText(key)[index], { target: { value } });
const click = (text: string) => fireEvent.click(screen.getByText(text));
test.each(["everyone", "author", "selected", "nobody"])(
  "edits effective access, overrides and %s approval",
  async (kind) => {
    const edit = vi.spyOn(client, "editBot").mockResolvedValue(bot);
    render(view());
    expect(screen.getByText(/Privacy mode/)).toBeTruthy();
    change("Who can approve in Telegram", kind);
    expect(screen.getAllByText(/Decisions can always/).length).toBeGreaterThan(0);
    change("Allowed users", "1,2");
    click("Enable private chats");
    click("Add group");
    change("Group ID", "-10");
    change("While agent is busy", "queue", 2);
    change("Allowed users", "everyone", 1);
    change("Respond to", "all");
    click("Add topic");
    click("General");
    change("Allowed users", "selected", 2);
    change("While agent is busy", "steer", 3);
    change("Who can steer", "everyone", 1);
    change("Steer on", "any", 1);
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
  },
);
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
