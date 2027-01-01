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
  mount(false);
  const row = await screen.findByRole("link", { name: /@test_bot.*Developer/ });
  expect(row.textContent).not.toContain(b.identity.id);
  expect(row.textContent).not.toContain(agentId);
  expect(row.getAttribute("href")).toBe("#/gateways/telegram/" + id);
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
test("shows polling health without account activation or assignment previews", async () => {
  const read = vi.spyOn(client, "getAssignments");
  mount();
  await screen.findByText("idle");
  expect(screen.getByText(/Integrations tab to enable/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /enable|disable/i })).toBeNull();
  vi.mocked(client.listBots).mockResolvedValue({
    bots: [{ ...b, status: "polling", revision: 2 }],
  });
  fireEvent.focus(window);
  await screen.findByText("polling");
  expect(screen.queryByRole("button", { name: /enable|disable/i })).toBeNull();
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
  mount(true, [agent, other]);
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

test("links to a retained connection without exposing the deleted agent ID", async () => {
  mount(true, []);
  const link = await screen.findByRole("link", { name: /Deleted agent/ });
  expect(link.textContent).not.toContain(agentId);
  expect(link.getAttribute("href")).toBe("#/agents/" + agentId + "?bot=" + id);
  expect(screen.queryByText("Disconnect")).toBeNull();
});
