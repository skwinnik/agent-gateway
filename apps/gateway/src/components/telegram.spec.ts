// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { client, ManagementError } from "../client";
import type { Agent } from "../resources";
import { defaults, type Bot } from "../telegram/policy";
import { Telegram } from "./telegram";
import { AppSidebar } from "./app-sidebar";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
const agentId = crypto.randomUUID(),
  id = crypto.randomUUID();
const agent = { name: "Developer", agentId, runtimeId: "work", available: true } as Agent;
const b: Bot = {
  botId: id,
  enabled: false,
  identity: {
    id: "100",
    usernames: ["test_bot"],
    privacy: true,
    privateTopics: false,
    canJoin: true,
  },
  settings: defaults(agentId),
  revision: 1,
  status: "disabled",
  diagnostic: null,
};
function mount(detail = true, agents = [agent]) {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents });
  vi.spyOn(client, "listBots").mockResolvedValue({ bots: [b] });
  return render(createElement(Telegram, { id: detail ? id : undefined }));
}
const click = (text: string) => fireEvent.click(screen.getByRole("button", { name: text }));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
test.each([true, false])("Telegram deep link survives reload on mobile=%s", async (mobile) => {
  history.replaceState(null, "", "/#/gateways/telegram/" + id);
  const close = vi.fn();
  render(createElement(AppSidebar, { mobile, open: true, close }));
  const link = await screen.findByRole("link", { name: "Telegram" });
  expect(link.getAttribute("aria-current")).toBe("page");
  expect(link.getAttribute("href")).toBe("#/gateways/telegram");
  fireEvent.click(link);
  expect(close).toHaveBeenCalled();
});
test("Add bot only accepts a currently available default agent", async () => {
  const other = { ...agent, agentId: crypto.randomUUID() };
  const unavailable = { ...agent, agentId: crypto.randomUUID(), available: false };
  mount(false, [other, agent, unavailable]);
  await screen.findByText("@test_bot");
  click("Add bot");
  change("Bot token", "100:private");
  const dialog = within(screen.getByRole("dialog"));
  const picker = dialog.getByRole("combobox", { name: "Default agent" });
  const submit = dialog.getByRole("button", { name: "Verify and add" });
  expect(submit.hasAttribute("disabled")).toBe(true);
  fireEvent.pointerDown(picker, { button: 0, pointerType: "mouse" });
  const list = within(await screen.findByRole("listbox"));
  expect(list.getAllByRole("option")).toHaveLength(2);
  const option = list.getByRole("option", { name: new RegExp(agentId.slice(0, 8)) });
  expect(option.textContent).toContain(agent.runtimeId);
  fireEvent.click(option);
  expect(picker.getAttribute("aria-expanded")).toBe("false");
  expect(picker.title).toContain(agentId.slice(0, 8));
  expect(submit.hasAttribute("disabled")).toBe(false);

  vi.mocked(client.listAgents).mockResolvedValue({ agents: [other] });
  fireEvent.focus(window);
  await waitFor(() => expect(picker.textContent).toBe("Select an agent"));
  expect(submit.hasAttribute("disabled")).toBe(true);
});
test("clears credentials on rejected creation and rotation and confirms removal", async () => {
  const create = vi
    .spyOn(client, "createBot")
    .mockRejectedValue(new ManagementError("telegram_bot_exists", "Already added"));
  const ui = mount(false);
  await screen.findByText("@test_bot");
  click("Add bot");
  change("Bot token", "100:private");
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Default agent" }), { key: "ArrowDown" });
  const list = within(await screen.findByRole("listbox"));
  fireEvent.click(list.getByRole("option", { name: /Developer/ }));
  click("Verify and add");
  await screen.findByText("Already added");
  expect((screen.getByLabelText("Bot token") as HTMLInputElement).value).toBe("");
  expect(create).toHaveBeenCalledExactlyOnceWith("100:private", agentId);
  click("Cancel");
  ui.rerender(createElement(Telegram, { id }));
  const rotate = vi.spyOn(client, "editBot").mockRejectedValue(Error());
  click("Replace token");
  change("Bot token", "100:rotate");
  click("Verify and replace");
  await waitFor(() => expect(rotate).toHaveBeenCalledOnce());
  expect((screen.getByLabelText("Bot token") as HTMLInputElement).value).toBe("");
  click("Cancel");
  const remove = vi.spyOn(client, "deleteBot").mockResolvedValue(undefined);
  click("Remove bot");
  expect(remove).not.toHaveBeenCalled();
  click("Confirm");
  await waitFor(() => expect(remove).toHaveBeenCalledExactlyOnceWith(id));
});
test("shows saved audience before enabling and refreshes the status", async () => {
  mount();
  await screen.findByText("@test_bot");
  const edit = vi.spyOn(client, "editBot").mockResolvedValue({ ...b, enabled: true });
  click("Enable bot");
  expect(screen.getByText(/Private · Disabled/)).toBeTruthy();
  vi.mocked(client.listBots).mockResolvedValue({
    bots: [{ ...b, enabled: true, status: "polling", revision: 2 }],
  });
  click("Confirm");
  await screen.findByText("polling");
  expect(edit).toHaveBeenCalledWith(id, { revision: 1, enabled: true });
  click("Disable bot");
  click("Confirm");
  await waitFor(() => expect(edit).toHaveBeenCalledWith(id, { revision: 2, enabled: false }));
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
test.each(["topic", "user", "group"] as const)(
  "shows and confirms only a detected %s after preview",
  async (kind) => {
    const d = {
      id: crypto.randomUUID(),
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
    const edit = vi.spyOn(client, "editBot").mockResolvedValue(b);
    mount();
    await screen.findByText("@test_bot");
    const detect = "Detect " + kind + " from Telegram";
    click(detect);
    await screen.findByText(d.command);
    click("Cancel");
    expect(cancel).toHaveBeenCalledWith(id, d.id);
    click(detect);
    await screen.findByText(d.command);
    click("Check for match");
    await screen.findByText(/Observed/);
    expect(screen.queryByText(d.command)).toBeNull();
    expect(edit).not.toHaveBeenCalled();
    click("Confirm " + kind);
    await waitFor(() => expect(edit).toHaveBeenCalledOnce());
    const input = edit.mock.calls[0][1];
    expect(input.discoveryId).toBe(d.id);
    if (kind === "topic")
      expect(input.settings?.groups[0]).toMatchObject({
        topicScope: "selected",
        topics: [{ topicId: "17" }],
      });
    if (kind === "user") expect(input.settings?.private.users).toEqual(["12"]);
  },
);
test("keeps the reviewed audience and revision when another operator edits a bot", async () => {
  mount();
  await screen.findByText("@test_bot");
  click("Enable bot");
  const edit = vi
    .spyOn(client, "editBot")
    .mockRejectedValue(new ManagementError("telegram_bot_changed", "Review the new revision."));
  vi.mocked(client.listBots).mockResolvedValue({
    bots: [
      { ...b, revision: 2, settings: { ...b.settings, private: { enabled: true, users: ["32"] } } },
    ],
  });
  fireEvent.focus(window);
  await screen.findByText(/Revision 2/);
  expect(screen.getByText(/Private · Disabled/)).toBeTruthy();
  click("Confirm");
  await screen.findByText("Review the new revision.");
  expect(edit).toHaveBeenCalledWith(id, { revision: 1, enabled: true });
});
