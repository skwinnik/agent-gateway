// @vitest-environment happy-dom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { client, ManagementError } from "../client";
import type { Agent, Conversation } from "../resources";
import { Chats } from "./chats";
import { chatLink } from "../navigation";

const now = new Date().toISOString();
const agent: Agent = {
  name: "Developer",
  agentId: crypto.randomUUID(),
  daemonId: crypto.randomUUID(),
  runtimeId: "work",
  workspace: "/app",
  environmentRevision: 1,
  available: true,
  unavailableReason: null,
  createdAt: now,
  updatedAt: now,
  chatCount: 2,
  writableChatCount: 2,
};
const chat: Conversation = {
  conversationId: crypto.randomUUID(),
  agentName: agent.name,
  agentId: agent.agentId,
  title: "Review",
  canSend: true,
  source: "web",
  status: "active",
  createdAt: now,
  lastActivityAt: now,
  preview: null,
  archivedAt: null,
  readOnlyReason: null,
  agentDeleted: false,
  agentAvailable: true,
  messageCount: 0,
  messages: [],
  snapshot: {
    daemonId: agent.daemonId,
    daemonName: "Studio",
    runtimeId: "work",
    workspace: "/app",
    environmentRevision: 1,
  },
};
const other = { ...chat, conversationId: crypto.randomUUID(), title: "Build" };
function navigate(hash: string) {
  act(() => {
    history.replaceState(null, "", hash);
    window.dispatchEvent(new Event("hashchange"));
  });
}
function open(id?: string) {
  navigate(chatLink(id));
  render(createElement(Chats));
}
beforeEach(() => {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent] });
  vi.spyOn(client, "listConversations").mockResolvedValue({ conversations: [chat, other] });
  vi.spyOn(client, "getConversation").mockImplementation(async (id) =>
    id === chat.conversationId ? chat : other,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});

async function chooseFilter(label: string, name: string | RegExp) {
  const trigger = screen.getByRole("combobox", { name: label });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  const list = within(await screen.findByRole("listbox"));
  fireEvent.click(list.getByRole("option", { name }));
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
}

test("the list and history show independent skeletons until each request settles", async () => {
  let finish!: (chat: Conversation) => void;
  vi.mocked(client.getConversation).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  open(chat.conversationId);
  const list = within(screen.getByLabelText("Chat list"));
  const thread = within(screen.getByLabelText("Conversation"));
  expect(list.getByRole("status").querySelector('[data-slot="skeleton"]')).toBeTruthy();
  const loading = thread.getByRole("status");
  expect(loading.querySelector('[data-slot="skeleton"]')).toBeTruthy();
  await list.findByText("Review");
  expect(list.queryByRole("status")).toBeNull();
  expect(thread.getByRole("status")).toBe(loading);
  expect(thread.queryByLabelText("Message")).toBeNull();
  await act(async () => finish(chat));
  await thread.findByLabelText("Message");
  expect(thread.queryByRole("status")).toBeNull();
});

test("the agent dropdown distinguishes duplicate names and clears only the agent filter", async () => {
  const second = { ...agent, agentId: crypto.randomUUID() };
  vi.mocked(client.listAgents).mockResolvedValue({ agents: [agent, second] });
  vi.mocked(client.listConversations).mockResolvedValue({
    conversations: [chat, { ...other, agentId: second.agentId }],
  });
  navigate(chatLink(undefined, { status: "active", q: "i" }));
  render(createElement(Chats));
  await screen.findByText("Build");
  await chooseFilter("Filter by agent", new RegExp(second.agentId.slice(0, 8)));
  expect(screen.getByLabelText("Filter by agent").textContent).toBe(second.name);
  expect(screen.queryByText("Review")).toBeNull();
  expect(screen.getByText("Build")).toBeTruthy();
  expect(location.hash).toContain(second.agentId);
  await chooseFilter("Filter by agent", "All agents");
  expect(screen.getByLabelText("Filter by agent").textContent).toBe("All agents");
  expect(screen.getByText("Review")).toBeTruthy();
  expect(location.hash).toBe(chatLink(undefined, { status: "active", q: "i" }));
});

test("the status filter separates writable, read-only and archived chats", async () => {
  const locked = { ...other, canSend: false, status: "read-only" as const };
  const external = {
    ...chat,
    conversationId: crypto.randomUUID(),
    title: "External",
    source: "external",
    canSend: false,
  };
  vi.mocked(client.listConversations).mockImplementation(async (filters) => ({
    conversations: filters?.archived
      ? [chat, locked].map((c) => ({ ...c, archivedAt: now }))
      : [chat, locked, external],
  }));
  open();
  await screen.findByText("Review");
  const filter = screen.getByLabelText("Filter by status");
  expect(filter.textContent).toBe("Current");
  expect(screen.queryByText("Build")).toBeNull();
  expect(screen.queryByText("External")).toBeNull();
  await chooseFilter("Filter by status", "Read-only");
  expect(screen.queryByText("Review")).toBeNull();
  expect(screen.getByText("Build")).toBeTruthy();
  expect(screen.getByText("External")).toBeTruthy();
  await chooseFilter("Filter by status", "Archived");
  expect(location.hash).toBe("#/chats?archived=true");
  await screen.findByText("Review");
  expect(screen.getByText("Build")).toBeTruthy();
  expect(screen.queryByText("External")).toBeNull();
  await chooseFilter("Filter by status", "Current");
  await screen.findByText("Review");
  expect(location.hash).toBe("#/chats");
  expect(screen.queryByText("Build")).toBeNull();
});

test("mobile back and switching chat views preserve agent and title filters", async () => {
  vi.mocked(client.listConversations).mockResolvedValue({
    conversations: [{ ...chat, status: "read-only", canSend: false }, other],
  });
  open();
  await screen.findByText("Build");
  await chooseFilter("Filter by agent", /Developer/);
  await chooseFilter("Filter by status", "Read-only");
  fireEvent.change(screen.getByLabelText("Search chats"), { target: { value: "rev" } });
  expect(screen.queryByText("Build")).toBeNull();
  const href = screen.getByText("Review").closest("a")!.hash;
  navigate(href);
  await screen.findByRole("heading", { name: "Review" });
  const back = screen.getByLabelText("Back to chats").getAttribute("href")!;
  expect(back).toContain(agent.agentId);
  expect(back).toContain("q=rev");
  expect(back).toContain("status=read-only");
  navigate(back);
  expect(screen.getByLabelText("Filter by status").textContent).toBe("Read-only");
  await chooseFilter("Filter by status", "Archived");
  expect(location.hash).toContain("archived=true");
  expect(location.hash).toContain(agent.agentId);
  expect(location.hash).toContain("q=rev");
  expect(location.hash).not.toContain("status=");
  fireEvent.change(screen.getByLabelText("Search chats"), { target: { value: "missing" } });
  expect(screen.getByText("No matching chats")).toBeTruthy();
});

test("New chat offers available agents only and starts independent threads", async () => {
  const create = vi
    .spyOn(client, "createConversation")
    .mockResolvedValueOnce(chat)
    .mockResolvedValueOnce(other);
  vi.mocked(client.listAgents).mockResolvedValue({
    agents: [agent, { ...agent, agentId: crypto.randomUUID(), available: false }],
  });
  open();
  for (const record of [chat, other]) {
    fireEvent.click(await screen.findByRole("button", { name: "New chat" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getAllByRole("option")).toHaveLength(2);
    fireEvent.change(dialog.getByLabelText("Agent"), { target: { value: agent.agentId } });
    expect(dialog.getByText("work · /app")).toBeTruthy();
    fireEvent.click(dialog.getByText("Start chat"));
    await waitFor(() => expect(location.hash).toContain(record.conversationId));
  }
  expect(create.mock.calls).toEqual([[agent.agentId], [agent.agentId]]);
});

test("empty lists explain how to create or repair an agent", async () => {
  vi.mocked(client.listAgents).mockResolvedValue({ agents: [] });
  vi.mocked(client.listConversations).mockResolvedValue({ conversations: [] });
  open();
  await screen.findByText("No current chats");
  fireEvent.click(screen.getByRole("button", { name: "New chat" }));
  expect(screen.getByText("Create or repair an agent").getAttribute("href")).toBe("#/agents");
  expect(screen.getByText("Start chat").hasAttribute("disabled")).toBe(true);
});

const pair = [
  {
    messageId: crypto.randomUUID(),
    role: "user" as const,
    simulated: false,
    createdAt: now,
    text: "first\nsecond",
  },
  {
    messageId: crypto.randomUUID(),
    role: "assistant" as const,
    simulated: true,
    createdAt: now,
    text: "Progressively displayed demo response with a distinctive ending.",
  },
] as const;
const saved = { ...chat, messageCount: 2, messages: [...pair] };
function submit(input: HTMLElement) {
  fireEvent.change(input, { target: { value: "first\nsecond" } });
  fireEvent.keyDown(input, { key: "Enter" });
}

test("Shift+Enter retains input, Enter sends once and switching cancels the demo reveal", async () => {
  const send = vi.spyOn(client, "sendMessage").mockImplementation(async () => {
    vi.mocked(client.getConversation).mockImplementation(async (id) =>
      id === chat.conversationId ? saved : other,
    );
    return { messages: [...pair] };
  });
  open(chat.conversationId);
  const input = await screen.findByLabelText("Message");
  fireEvent.change(input, { target: { value: "first" } });
  expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(true);
  expect(send).not.toHaveBeenCalled();
  submit(input);
  await screen.findByText("You");
  expect(send).toHaveBeenCalledExactlyOnceWith(chat.conversationId, "first\nsecond");
  expect(screen.getByText("Demo")).toBeTruthy();
  expect(screen.queryByText(/distinctive ending/)).toBeNull();
  navigate(chatLink(other.conversationId));
  await screen.findByRole("heading", { name: "Build" });
  expect(screen.queryByText("You")).toBeNull();
  navigate(chatLink(chat.conversationId));
  await screen.findByText(/distinctive ending/);
  expect(screen.getAllByText("You")).toHaveLength(1);
  expect(document.querySelectorAll("time[datetime]").length).toBeGreaterThanOrEqual(4);
  expect(send).toHaveBeenCalledOnce();
});

test("Markdown preserves code and breaks without raw HTML, script links or external images", async () => {
  const text =
    "**Bold**\nline\n\n```js\nconst x = 1;\n```\n\n<img src='bad'> ![track](https://bad.example) [link](javascript:alert)";
  vi.mocked(client.getConversation).mockResolvedValue({
    ...chat,
    messages: [{ ...pair[0], text }],
    messageCount: 1,
  });
  open(chat.conversationId);
  expect((await screen.findByText("Bold")).tagName).toBe("STRONG");
  expect(document.querySelector(".chat-text br")).toBeTruthy();
  expect(document.querySelector("pre code .hljs-keyword")?.textContent).toBe("const");
  expect(document.querySelector(".chat-text img, .chat-text a[href^='javascript'] ")).toBeNull();
});

test("uncertain delivery refetches history and never resubmits", async () => {
  const send = vi.spyOn(client, "sendMessage").mockRejectedValue(Error());
  open(chat.conversationId);
  submit(await screen.findByLabelText("Message"));
  await screen.findByText(/Could not confirm delivery/);
  expect(client.getConversation).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledOnce();
});

test("a stale Web send refreshes into a locked thread with the original environment", async () => {
  const send = vi.spyOn(client, "sendMessage").mockImplementation(async () => {
    vi.mocked(client.getConversation).mockResolvedValue({
      ...saved,
      agentName: "Renamed",
      status: "read-only",
      canSend: false,
      readOnlyReason: "environment_changed",
    });
    throw new ManagementError("conversation_read_only", "Closed");
  });
  open(chat.conversationId);
  submit(await screen.findByLabelText("Message"));
  const thread = within(screen.getByLabelText("Conversation"));
  await thread.findByText(/environment changed/);
  expect(thread.queryByLabelText("Message")).toBeNull();
  expect(thread.queryByLabelText("Send message")).toBeNull();
  expect(thread.getByRole("button", { name: "New chat" })).toBeTruthy();
  expect(send).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByLabelText("Chat details"));
  const details = within(screen.getByRole("dialog"));
  for (const value of [
    "Renamed",
    "Read-only",
    "Studio",
    "/app",
    "work",
    agent.daemonId,
    chat.conversationId,
    "Copy ID",
    "1",
    "2",
  ])
    expect(details.getByText(value)).toBeTruthy();
});

test.each(["deleted", "external"])("audit %s conversations without send controls", async (mode) => {
  vi.mocked(client.getConversation).mockResolvedValue(
    mode === "deleted"
      ? {
          ...saved,
          agentDeleted: true,
          agentAvailable: false,
          status: "read-only",
          canSend: false,
          readOnlyReason: "agent_deleted",
        }
      : { ...saved, source: "external", canSend: false },
  );
  open(chat.conversationId);
  const thread = within(screen.getByLabelText("Conversation"));
  await thread.findByText(/distinctive ending/);
  expect(thread.queryByRole("textbox")).toBeNull();
  expect(thread.queryByLabelText("Send message")).toBeNull();
  expect(thread.queryByRole("button", { name: "New chat" })).toBeNull();
  expect(
    thread.getByText(mode === "deleted" ? /agent was deleted/ : /only review messages/),
  ).toBeTruthy();
});

test("row rename, thread archive and manual restoration keep the title and lock", async () => {
  let record: Conversation = { ...chat, title: null };
  vi.mocked(client.getConversation).mockImplementation(async () => record);
  vi.mocked(client.listConversations).mockImplementation(async (filters) => ({
    conversations: !!filters?.archived === !!record.archivedAt ? [record] : [],
  }));
  const update = vi.spyOn(client, "updateConversation").mockImplementation(async (_, edit) => {
    record = {
      ...record,
      title: "title" in edit ? edit.title : record.title,
      archivedAt: edit.archived ? now : null,
    };
    return record;
  });
  open(chat.conversationId);
  const thread = within(screen.getByLabelText("Conversation"));
  const list = within(screen.getByLabelText("Chat list"));
  async function choose(region: ReturnType<typeof within>, option: string) {
    fireEvent.pointerDown(await region.findByLabelText("Chat actions"), {
      button: 0,
      pointerType: "mouse",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: option }));
  }
  await choose(list, "Rename");
  fireEvent.change(await screen.findByLabelText("Chat title"), { target: { value: "Manual" } });
  fireEvent.click(screen.getByText("Save title"));
  await thread.findByRole("heading", { name: "Manual" });
  await choose(thread, "Archive");
  await list.findByText("No current chats");
  expect(list.getByLabelText("Filter by status").textContent).toBe("Current");
  vi.spyOn(client, "sendMessage").mockImplementation(async () => {
    record = { ...record, messages: [...pair], messageCount: 2 };
    return { messages: [...pair] };
  });
  submit(await thread.findByLabelText("Message"));
  await thread.findByText("You");
  expect(record.archivedAt).toBe(now);
  expect(update).toHaveBeenCalledTimes(2);
  record = {
    ...record,
    readOnlyReason: "runtime_deleted",
    canSend: false,
    status: "read-only",
    agentAvailable: false,
  };
  await chooseFilter("Filter by status", "Archived");
  await list.findByText("Manual");
  expect(list.getByLabelText("Filter by status").textContent).toBe("Archived");
  await choose(list, "Unarchive");
  await list.findByText("No archived chats");
  await chooseFilter("Filter by status", "Read-only");
  navigate((await list.findByText("Manual")).closest("a")!.hash);
  const restored = within(screen.getByLabelText("Conversation"));
  await restored.findByText(/original runtime was removed/);
  expect(restored.getByRole("heading", { name: "Manual" })).toBeTruthy();
  expect(update.mock.calls.map(([, edit]) => edit)).toEqual([
    { title: "Manual" },
    { archived: true },
    { archived: false },
  ]);
});
