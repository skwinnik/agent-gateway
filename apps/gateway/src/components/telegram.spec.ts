// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { client, ManagementError } from "../client";
import type { Agent, BotAccount } from "../resources";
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
const b: BotAccount = {
  botId: id,
  enabled: false,
  identity: {
    id: "100",
    usernames: ["test_bot"],
    privacy: true,
    privateTopics: false,
    canJoin: true,
  },
  connectedAgentIds: [agentId],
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
test("creates a bot without any agents", async () => {
  mount(false, []);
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
  const ui = mount(false);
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
  const read = vi.spyOn(client, "getAssignments").mockResolvedValue({
    botId: id,
    revision: 1,
    assignments: [
      {
        ownerId: agentId,
        kind: "all",
        chatId: "-5",
        enabled: true,
        audience: { kind: "everyone" },
      },
      {
        ownerId: crypto.randomUUID(),
        kind: "topic",
        topicId: "general",
        chatId: "-5",
        enabled: false,
        audience: { kind: "selected", users: ["32"] },
      },
    ],
  });
  click("Enable bot");
  expect(await screen.findByText(/Exception.*General.*Disabled.*32/)).toBeTruthy();
  expect(screen.getByText(/All topics.*Everyone/)).toBeTruthy();
  expect(read).toHaveBeenCalledExactlyOnceWith(id);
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

test("links to both agent cards without any connection controls", async () => {
  const other = { ...agent, agentId: crypto.randomUUID(), name: "DevOps" };
  mount(true, [agent, other]);
  vi.mocked(client.listBots).mockResolvedValue({
    bots: [{ ...b, connectedAgentIds: [agentId, other.agentId] }],
  });
  fireEvent.focus(window);
  for (const a of [agent, other]) {
    const link = await screen.findByRole("link", { name: new RegExp(a.name + ".*" + a.agentId) });
    expect(link.getAttribute("href")).toBe("#/agents/" + a.agentId + "?bot=" + id);
  }
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(
    screen.queryByRole("button", { name: /^Connect|^Settings|^Enable$|^Disable$|^Disconnect/ }),
  ).toBeNull();
  expect(screen.queryByText("Private chats")).toBeNull();
});
test("keeps a reviewed revision and prevents enabling on a mismatched preview", async () => {
  mount();
  const read = vi
    .spyOn(client, "getAssignments")
    .mockResolvedValueOnce({ botId: id, revision: 0, assignments: [] })
    .mockResolvedValue({ botId: id, revision: 1, assignments: [] });
  const edit = vi
    .spyOn(client, "editBot")
    .mockRejectedValue(new ManagementError("telegram_bot_changed", "Review the new revision."));
  await screen.findByText("Enable bot");
  click("Enable bot");
  await screen.findByText(/Cancel and review/);
  expect(screen.getByText("Confirm").hasAttribute("disabled")).toBe(true);
  click("Cancel");
  click("Enable bot");
  await screen.findByText(/No access grants/);
  vi.mocked(client.listBots).mockResolvedValue({ bots: [{ ...b, revision: 2 }] });
  fireEvent.focus(window);
  await screen.findByText(/Revision 2/);
  click("Confirm");
  await screen.findByText("Review the new revision.");
  expect(read).toHaveBeenCalledTimes(2);
  expect(edit).toHaveBeenCalledWith(id, { revision: 1, enabled: true });
});
test("shows a setup link for an empty account and accepts a same-account rotation", async () => {
  mount();
  vi.mocked(client.listBots).mockResolvedValue({ bots: [{ ...b, connectedAgentIds: [] }] });
  const edit = vi.spyOn(client, "editBot").mockResolvedValue(b);
  fireEvent.focus(window);
  expect((await screen.findByRole("link", { name: "Agents" })).getAttribute("href")).toBe(
    "#/agents",
  );
  click("Replace token");
  change("Bot token", "100:new");
  click("Verify and replace");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(edit).toHaveBeenCalledExactlyOnceWith(id, { revision: 1, token: "100:new" });
});

test("links to a retained connection by deleted agent ID", async () => {
  mount(true, []);
  const link = await screen.findByRole("link", { name: /Deleted agent/ });
  expect(link.textContent).toContain(agentId);
  expect(link.getAttribute("href")).toBe("#/agents/" + agentId + "?bot=" + id);
  expect(screen.queryByText("Disconnect")).toBeNull();
});
