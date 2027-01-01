// @vitest-environment happy-dom
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { Dashboard } from "../dashboard";
import { management } from "../management";
import { Store } from "../store";
import { Daemons } from "../daemons";
import { Coordinator } from "../coordinator";
import { Telegram } from "../telegram/polling";
import { access } from "../telegram/policy";
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { client } from "../client";
import { TelegramDirectory } from "./telegram-directory";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
test("handles a slow directory, retry and an empty directory independently of bot loading", async () => {
  let fail!: () => void;
  vi.spyOn(client, "listBots").mockResolvedValue({ bots: [] });
  vi.spyOn(client, "getDirectory")
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    )
    .mockResolvedValue({ users: [], groups: [] });
  render(createElement(TelegramDirectory));
  expect(screen.getByRole("status").textContent).toMatch(/Loading users/);
  await act(async () => fail());
  fireEvent.click(await screen.findByText("Retry"));
  await screen.findByText("No saved users yet");
  expect(screen.getByText("No saved groups yet")).toBeTruthy();
});

const bot = {
  botId: crypto.randomUUID(),
  revision: 1,
  identity: { id: "100", usernames: ["test_bot"] },
} as import("../resources").BotAccount;
const challenge = {
  botId: bot.botId,
  id: crypto.randomUUID(),
  kind: "topic" as const,
  revision: 1,
  chatId: "-5",
  expires: Date.now() + 300000,
  state: "waiting" as const,
  candidate: null,
  command: "/connect@test_bot example",
};
test("chooses a bot, checks the group and refreshes the directory without patching any connection", async () => {
  const saved = {
    kind: "topic" as const,
    chatId: "-5",
    groupName: "Team",
    topicId: "8",
    name: "Builds",
  };
  vi.spyOn(client, "listBots").mockResolvedValue({
    bots: [
      {
        ...bot,
        botId: crypto.randomUUID(),
        identity: { ...bot.identity, usernames: ["other_bot"] },
      },
      bot,
    ],
  });
  const group = { name: "Team", chatId: "-5", topics: [] };
  vi.spyOn(client, "getDirectory")
    .mockResolvedValueOnce({ users: [], groups: [group] })
    .mockResolvedValue({
      users: [],
      groups: [{ ...group, topics: [{ name: "Builds", topicId: "8" }] }],
    });
  const patch = vi.spyOn(client, "editConnection");
  vi.spyOn(client, "startDirectoryDiscovery").mockResolvedValue(challenge);
  vi.spyOn(client, "getDirectoryDiscovery").mockResolvedValue({
    ...challenge,
    state: "matched",
    candidate: saved,
  });
  vi.spyOn(client, "confirmDirectoryDiscovery").mockResolvedValue(saved);
  render(createElement(TelegramDirectory));
  fireEvent.click((await screen.findAllByRole("button", { name: "Add topic" }))[1]);
  fireEvent.pointerDown(screen.getByRole("combobox", { name: "Telegram bot" }), {
    button: 0,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("option", { name: "@test_bot" }));
  await screen.findByText(challenge.command);
  expect(client.startDirectoryDiscovery).toHaveBeenCalledWith(bot.botId, {
    kind: "topic",
    revision: 1,
    chatId: "-5",
  });
  fireEvent.click(screen.getByText("Check for match"));
  await screen.findByText("Save topic");
  expect(screen.queryByText(challenge.command)).toBeNull();
  expect(screen.getByRole("dialog").textContent).toContain("Builds");
  fireEvent.click(screen.getByText("Save topic"));
  await screen.findByText("Builds");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(client.confirmDirectoryDiscovery).toHaveBeenCalledWith(bot.botId, challenge.id, 1);
  expect(patch).not.toHaveBeenCalled();
});
test("handles a failed request, expiry, retry and cancellation", async () => {
  vi.spyOn(client, "listBots").mockResolvedValue({ bots: [bot] });
  vi.spyOn(client, "getDirectory").mockResolvedValue({ users: [], groups: [] });
  const d = { ...challenge, kind: "user" as const, chatId: null, command: "/connect test" };
  vi.spyOn(client, "startDirectoryDiscovery")
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ ...d, expires: Date.now() - 1 })
    .mockResolvedValue(d);
  const cancel = vi.spyOn(client, "cancelDirectoryDiscovery").mockResolvedValue();
  render(createElement(TelegramDirectory));
  fireEvent.click(await screen.findByRole("button", { name: "Add user" }));
  await screen.findByText(/Could not start/);
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText(/Command expired/);
  fireEvent.click(screen.getByText("Retry"));
  await screen.findByText(d.command);
  fireEvent.click(screen.getByText("Cancel"));
  expect(cancel).toHaveBeenCalledWith(bot.botId, d.id);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("reuses names across bots after restart and separates draft changes from live access", async () => {
  const folder = mkdtempSync(join(tmpdir(), "telegram-directory-"));
  const file = join(folder, "gateway.db");
  const browser = (window as unknown as import("happy-dom").Window).happyDOM;
  const before = location.href;
  async function launch() {
    const store = new Store(file);
    const coordinator = new Coordinator(store, () => false);
    vi.spyOn(store.bots.api, "call").mockImplementation(async (token, method) => {
      if (method === "getMe")
        return { id: Number(token.split(":")[0]), is_bot: true, username: "bot_" + token[0] };
      if (method === "getWebhookInfo") return { url: "" };
      if (method === "getUpdates") return [];
      throw Error("Unexpected bot operation");
    });
    const reader = new Telegram(store, coordinator);
    const server = management(
      new Daemons(store, "wss://test.invalid/ws", () => undefined),
      store,
      { call: vi.fn(), listModels: vi.fn() },
      coordinator,
    );
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    browser.setURL("http://127.0.0.1:" + (server.address() as AddressInfo).port + "/");
    return {
      store,
      reader,
      close() {
        reader.close();
        server.endStreams();
        server.close();
        server.closeAllConnections();
        store.close();
      },
    };
  }
  let gateway = await launch();
  let serial = 0;
  const click = async (name: string) =>
    fireEvent.click(await screen.findByRole("button", { name }));
  async function receive(botId: string, kind: "user" | "group" | "topic") {
    const code = await screen.findByText(/^\/connect/);
    const text = code.textContent!;
    const group = { id: -5, type: "supergroup", is_forum: true, title: "Team" };
    const message = {
      message_id: ++serial,
      from: { id: 12, is_bot: false, first_name: "Anna" },
      date: Math.floor(Date.now() / 1000),
      chat: kind === "user" ? { id: 12, type: "private" } : group,
      ...(kind === "topic" && { message_thread_id: 8, is_topic_message: true }),
      text,
      entities: [{ type: "bot_command", offset: 0, length: text.indexOf(" ") }],
    };
    await gateway.reader.consume(
      gateway.store.bots.get(botId),
      { update_id: serial, message },
      new AbortController().signal,
    );
    await click("Check for match");
    await click("Save " + kind);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
  async function pick(label: string, option: string) {
    fireEvent.keyDown(await screen.findByRole("combobox", { name: label }), { key: "ArrowDown" });
    fireEvent.keyDown(await screen.findByRole("option", { name: option }), { key: "Enter" });
  }
  try {
    const first = await client.createBot("1:example");
    const page = render(createElement(TelegramDirectory));
    await click("Add user");
    await receive(first.botId, "user");
    await screen.findByText("Anna");
    await click("Add group");
    await receive(first.botId, "group");
    await screen.findByText("Team");
    expect(await client.getDirectory()).toEqual({
      users: [{ userId: "12", name: "Anna" }],
      groups: [{ chatId: "-5", name: "Team", topics: [] }],
    });
    expect((await client.getBot(first.botId)).connectedAgentIds).toEqual([]);
    page.unmount();
    gateway.close();
    gateway = await launch();
    const { store } = gateway;
    const { botId, revision } = await client.createBot("2:example");
    const agent = store.history.createAgent({
      daemonId: store.create("Work").daemonId,
      name: "Developer",
      runtimeId: "work",
      workspace: "/app",
    });
    const pair = await client.createConnection(agent.agentId, botId, revision);
    const read = () => client.getConnection(agent.agentId, botId);
    const allowed = () =>
      access(store.bots.get(botId), { chatId: "12", topicId: "root", private: true }, "12");
    vi.spyOn(client, "watch").mockReturnValue(vi.fn());
    history.replaceState(null, "", "/#/agents/" + agent.agentId + "?bot=" + botId);
    const ui = render(createElement(Dashboard));
    await screen.findByText("Connection defaults");
    fireEvent.click(screen.getByText("Enable private chats"));
    await pick("Private users", "Anna");
    await pick("Choose group", "Team");
    await pick("Choose topic", "Add topic");
    await receive(botId, "topic");
    await screen.findByText("Unnamed topic");
    expect((await client.getDirectory()).groups[0].topics).toEqual([{ topicId: "8", name: null }]);
    expect(await read()).toEqual(pair);
    expect(allowed()).toBeUndefined();
    await click("Discard edits");
    await waitFor(() => expect(screen.queryByText("Save settings")).toBeNull());
    expect(await read()).toEqual(pair);
    fireEvent.click(screen.getByText("Enable private chats"));
    await pick("Private users", "Anna");
    await pick("Choose group", "Team");
    await pick("Choose topic", "Unnamed topic");
    await click("Save settings");
    // The save button changes its label while the connection and preview refresh.
    await waitFor(() => expect(screen.queryByText("Discard edits")).toBeNull());
    await waitFor(() => expect(screen.queryByText("Reload assignments")).toBeNull());
    expect(await read()).toMatchObject({
      enabled: false,
      settings: {
        private: { enabled: true, users: ["12"] },
        groups: [{ chatId: "-5", topics: [{ topicId: "8" }] }],
      },
    });
    expect(allowed()).toBeUndefined();
    fireEvent.click(await screen.findByRole("switch", { checked: false }));
    const confirm = await screen.findByRole("button", { name: "Confirm" });
    await waitFor(() => expect(confirm.hasAttribute("disabled")).toBe(false));
    fireEvent.click(confirm);
    await screen.findByRole("switch", { checked: true });
    expect((await read()).enabled).toBe(true);
    expect(allowed()?.agentId).toBe(agent.agentId);
    expect(store.history.conversations()).toEqual([]);
    expect((await client.getBot(first.botId)).status).toBe("idle");
    ui.unmount();
  } finally {
    cleanup();
    gateway.close();
    browser.setURL(before);
    rmSync(folder, { recursive: true });
  }
});
