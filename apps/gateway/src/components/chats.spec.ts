// @vitest-environment happy-dom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { client, ManagementError } from "../client";
import type { Agent, Conversation, Turn, Snapshot } from "../resources";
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
const watchers = new Map<string, (data: Snapshot) => void>();
function publish(
  conversation: Conversation,
  turns: Turn[] = [],
  availability: Snapshot["availability"] = "available",
  queue: Snapshot["queue"] = [],
) {
  const conversationId = conversation.conversationId;
  act(() =>
    watchers.get(conversationId)?.({
      conversationId,
      conversation,
      turns,
      queue,
      availability,
      cursor: 1,
    }),
  );
}
beforeEach(() => {
  watchers.clear();
  vi.spyOn(client, "watchConversation").mockImplementation((id, receive) => {
    watchers.set(id, receive);
    void vi
      .mocked(client.getConversation)
      .mock.results.at(-1)
      ?.value.then((conversation: Conversation) =>
        receive({
          conversationId: id,
          conversation,
          turns: [],
          availability: "available",
          cursor: 0,
        }),
      );
    return () => {
      watchers.delete(id);
    };
  });
  vi.spyOn(client, "listTurns").mockResolvedValue({ availability: "available", turns: [] });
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

async function openThreadMenu() {
  const thread = within(screen.getByLabelText("Conversation"));
  const trigger = await thread.findByRole("button", { name: "Chat actions" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  return within(await screen.findByRole("menu"));
}

async function openDebug() {
  const menu = await openThreadMenu();
  fireEvent.click(menu.getByRole("menuitem", { name: "Debug" }));
}

test("retry restores the chat list after a failed read without changing the filters", async () => {
  vi.mocked(client.listConversations).mockRejectedValueOnce(Error());
  vi.mocked(client.listAgents).mockRejectedValueOnce(Error());
  navigate(chatLink(undefined, { agentId: agent.agentId, q: "Review" }));
  render(createElement(Chats));
  const alert = within(await screen.findByRole("alert"));
  expect(alert.getByText("Could not load chats.")).toBeTruthy();
  fireEvent.click(alert.getByRole("button", { name: "Retry" }));
  await screen.findByText("Review");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText("Build")).toBeNull();
  expect(client.listConversations).toHaveBeenCalledTimes(2);
  expect(client.listAgents).toHaveBeenCalledTimes(2);
});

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
  const list = within(screen.getByLabelText("Chat list"));
  expect(list.getByText("Developer (2)")).toBeTruthy();
  await chooseFilter("Filter by agent", "Developer (2)");
  expect(screen.getByLabelText("Filter by agent").textContent).toBe("Developer (2)");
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

test("New chat displays None without a path or tooltip", async () => {
  vi.mocked(client.listAgents).mockResolvedValue({ agents: [{ ...agent, workspace: "scratch" }] });
  open();
  fireEvent.click(await screen.findByRole("button", { name: "New chat" }));
  const dialog = within(screen.getByRole("dialog"));
  const picker = dialog.getByRole("combobox", { name: "Agent" });
  fireEvent.pointerDown(picker, { button: 0, pointerType: "mouse" });
  fireEvent.click(await screen.findByRole("option", { name: /work\s+None/ }));
  expect(dialog.getByText("None")).toBeTruthy();
  expect(picker.hasAttribute("title")).toBe(false);
  expect(screen.getByRole("dialog").textContent).not.toMatch(/scratch|\/app|temporary/i);
});

test.each(["scratch", "/srv/" + "very-long-name/".repeat(40)])(
  "thread and details keep the original workspace %s",
  async (workspace) => {
    const original = { ...chat, snapshot: { ...chat.snapshot, workspace } };
    vi.mocked(client.getConversation).mockResolvedValue(original);
    open(chat.conversationId);
    const expected = workspace === "scratch" ? "None" : "Host path\n" + workspace;
    expect((await screen.findByText(expected.replace("\n", " "))).hasAttribute("title")).toBe(
      false,
    );
    fireEvent.click(screen.getByLabelText("Chat details"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Workspace").nextElementSibling?.textContent).toBe(expected);
    expect(dialog.textContent).not.toMatch(/scratch|\/app|temporary/i);
  },
);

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
    expect(dialog.getByText(/provider charges/)).toBeTruthy();
    const picker = dialog.getByRole("combobox", { name: "Agent" });
    expect(picker.textContent).toBe("Select an agent");
    fireEvent.pointerDown(picker, { button: 0, pointerType: "mouse" });
    const list = within(await screen.findByRole("listbox"));
    expect(list.getAllByRole("option")).toHaveLength(1);
    fireEvent.click(list.getByRole("option", { name: /Developer.*work\s+Host path\s+\/app/ }));
    expect(picker.textContent).toBe("Developer (1)");
    expect(dialog.getAllByText("Developer (1)")).toHaveLength(1);
    expect(picker.title).not.toContain(agent.agentId.slice(0, 8));
    expect(screen.getByRole("dialog").textContent).not.toContain(agent.daemonId);
    expect(dialog.getByText("Host path /app")).toBeTruthy();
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

const turn: Turn = {
  turnId: crypto.randomUUID(),
  requestId: crypto.randomUUID(),
  conversationId: chat.conversationId,
  userMessageId: pair[0].messageId,
  messageIds: pair.map((m) => m.messageId),
  state: "running",
  stopReason: null,
  failure: null,
  createdAt: now,
  updatedAt: now,
  finishedAt: null,
  permissions: [],
  tools: [],
  freshContext: false,
  choiceBy: null,
  reconnecting: false,
  promptAuthorized: true,
};
const mcpCall = {
  toolCallId: "gateway-mcp:first",
  title: "MCP",
  status: "pending",
  position: 1,
} as const;

function expectOrder(...elements: HTMLElement[]) {
  for (const [i, element] of elements.slice(1).entries())
    expect(
      elements[i].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
}

test("MCP calls stay on the left in call order before and between replies as statuses change", async () => {
  open(chat.conversationId);
  await screen.findByLabelText("Message");
  const messages = [
    { ...pair[0], text: "Check my tasks" },
    { ...pair[1], text: "First reply", simulated: false },
    { ...pair[1], messageId: crypto.randomUUID(), text: "Second reply", simulated: false },
  ];
  const named = { ...mcpCall, mcp: { server: "craft", remoteTool: "craft_write" } };
  const calls = [
    named,
    { ...named, toolCallId: "gateway-mcp:second" },
    { ...named, toolCallId: "gateway-mcp:third", position: 2 },
  ];
  const thread = { ...saved, messages, messageCount: messages.length };
  const live = { ...turn, messageIds: messages.map((m) => m.messageId) };
  publish(thread, [{ ...live, tools: calls }]);
  const user = await screen.findByText("Check my tasks");
  expect(user.closest(".items-end")).toBeTruthy();
  const rows = () => screen.getAllByText("craft_write").map((label) => label.parentElement!);
  const [a, b, c] = rows();
  expectOrder(user, a, b, screen.getByText("First reply"), c, screen.getByText("Second reply"));
  for (const row of [a, b, c]) expect(row.classList.contains("self-start")).toBe(true);
  publish(thread, [{ ...live, tools: [calls[0], { ...calls[1], status: "completed" }, calls[2]] }]);
  expect(rows()).toHaveLength(3);
  expect(within(a).getByText("Pending")).toBeTruthy();
  expect(within(b).getByText("Completed")).toBeTruthy();
  expect(within(c).getByText("Pending")).toBeTruthy();
  expect(screen.getAllByText("Working…")).toHaveLength(1);
});

test("a call without assistant text stays left before the single turn outcome", async () => {
  open(chat.conversationId);
  await screen.findByLabelText("Message");
  publish({ ...saved, messageCount: 1, messages: [pair[0]] }, [
    {
      ...turn,
      messageIds: [pair[0].messageId],
      state: "stopped",
      stopReason: "end_turn",
      finishedAt: now,
      tools: [{ ...mcpCall, status: "completed" }],
    },
  ]);
  const row = (await screen.findByText("MCP")).parentElement!;
  expect(row.classList.contains("self-start")).toBe(true);
  expect(within(row).getByText("completed")).toBeTruthy();
  expectOrder(screen.getByText("You"), row, screen.getByText("Completed"));
  expect(screen.getByLabelText("Conversation").querySelectorAll("time")).toHaveLength(1);
});

test("named activity wraps literal names and distinguishes an unknown outcome from failure", async () => {
  open(chat.conversationId);
  await screen.findByLabelText("Message");
  const server = "Dev · Ops / QA";
  const remoteTool = "updates:write." + "long_name-".repeat(32);
  const tool = { ...mcpCall, mcp: { server, remoteTool }, status: "failed" } as const;
  publish({ ...saved, messageCount: 1, messages: [pair[0]] }, [
    {
      ...turn,
      messageIds: [pair[0].messageId],
      state: "outcome_unknown",
      finishedAt: now,
      tools: [tool, { ...tool, toolCallId: "gateway-mcp:second", title: "MCP outcome unknown" }],
    },
  ]);
  const failed = await screen.findByText("Failed");
  const unknown = screen.getByText("Outcome unknown");
  expectOrder(failed, unknown, screen.getByText(/^Outcome unknown\. The agent/));
  for (const status of [failed, unknown]) {
    const row = status.parentElement!;
    expect(row.classList.contains("self-start")).toBe(true);
    expect(row.classList.contains("flex-wrap")).toBe(true);
    expect(row.textContent).toBe(server + remoteTool + status.textContent);
    expect(Array.from(row.children, (node) => node.textContent)).toEqual([
      server,
      remoteTool,
      status.textContent,
    ]);
    expect(row.querySelectorAll("bdi.wrap-anywhere")).toHaveLength(2);
    expect(within(row).getByText(remoteTool).classList.contains("font-mono")).toBe(true);
    expect(row.querySelector("button, details, [aria-label], [aria-expanded], [title]")).toBeNull();
  }
});

test("the composer takes focus on open, after a reply and when switching chats", async () => {
  open(chat.conversationId);
  const input = await screen.findByLabelText("Message");
  await waitFor(() => expect(document.activeElement).toBe(input));
  publish(saved, [turn]);
  expect(screen.getByLabelText("Message")).toBe(input);
  expect(document.activeElement).toBe(input);
  publish(saved, [{ ...turn, state: "stopped", finishedAt: now }]);
  const next = await screen.findByLabelText("Message");
  await waitFor(() => expect(document.activeElement).toBe(next));
  expect(next.getAttribute("placeholder")).toBe("Message the live agent…");
  screen.getByRole("link", { name: /Build/ }).focus();
  navigate(chatLink(other.conversationId));
  await screen.findByRole("heading", { name: "Build" });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Message")));
});

test("typing during submission and streaming keeps the draft until an explicit send", async () => {
  let accept!: (turn: Turn) => void;
  const response = new Promise<Turn>((resolve) => {
    accept = resolve;
  });
  const send = vi.spyOn(client, "submitTurn").mockReturnValueOnce(response).mockResolvedValue(turn);
  const stop = vi.spyOn(client, "cancelTurn").mockResolvedValue(turn);
  open(chat.conversationId);
  const input = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
  await waitFor(() => expect(input.disabled).toBe(false));
  submit(input);
  await waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(input.disabled).toBe(false);
  fireEvent.change(input, { target: { value: "next" } });
  expect(input.value).toBe("next");
  for (const width of [390, 1440]) {
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(width);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(screen.getByLabelText("Message")).toBe(input);
    expect(input.value).toBe("next");
  }
  await act(async () => accept(turn));
  expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
  fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
  publish({ ...saved, messages: [pair[0]], messageCount: 1 }, [turn]);
  fireEvent.change(input, { target: { value: "next\nquestion" } });
  input.setSelectionRange(4, 4);
  publish(saved, [turn]);
  expect(input.selectionStart).toBe(4);
  expect(stop).not.toHaveBeenCalled();
  publish(saved, [{ ...turn, state: "stopped", stopReason: "end_turn", finishedAt: now }]);
  expect(screen.getByLabelText("Message")).toBe(input);
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("next\nquestion");
  expect(input.selectionStart).toBe(4);
  expect(send).toHaveBeenCalledOnce();
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send).toHaveBeenLastCalledWith(chat.conversationId, expect.any(String), "next\nquestion");
});

test("Enter queues messages in order while the agent runs and Shift+Enter stays in the draft", async () => {
  const post = vi.spyOn(client, "enqueueMessage").mockResolvedValue();
  const resume = vi.spyOn(client, "resumeQueue").mockResolvedValue(turn);
  const remove = vi.spyOn(client, "removeQueuedMessage").mockResolvedValue();
  const send = vi.spyOn(client, "submitTurn").mockResolvedValue(turn);
  const stop = vi.spyOn(client, "cancelTurn");
  open(chat.conversationId);
  const input = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
  publish(saved, [turn]);
  fireEvent.change(input, { target: { value: "one" } });
  expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(true);
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(input.value).toBe("one");
  expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
  expect(input.value).toBe("");
  expect(document.activeElement).toBe(input);
  fireEvent.keyDown(input, { key: "Enter" });
  fireEvent.change(input, { target: { value: "two\nmore" } });
  fireEvent.click(screen.getByRole("button", { name: "Queue message" }));
  await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
  const queue = post.mock.calls.map(([, message]) => message);
  expect(queue.map((m) => m.text)).toEqual(["one", "two\nmore"]);
  expect(queue[0].requestId).not.toBe(queue[1].requestId);
  expect(send).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
  publish(saved, [turn], "available", queue);
  const list = within(screen.getByRole("region", { name: "Message queue" }));
  expect(list.getAllByRole("listitem")).toHaveLength(2);
  fireEvent.click(list.getByRole("button", { name: "Remove queued message 1" }));
  await waitFor(() =>
    expect(remove).toHaveBeenCalledExactlyOnceWith(chat.conversationId, queue[0].requestId),
  );
  publish(saved, [{ ...turn, state: "failed", finishedAt: now }], "available", [queue[1]]);
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Resume queue" }));
  await waitFor(() =>
    expect(resume).toHaveBeenCalledExactlyOnceWith(chat.conversationId, queue[1].requestId),
  );
});

test("stopping an active turn does not send or discard the next message", async () => {
  const send = vi.spyOn(client, "submitTurn");
  const stop = vi.spyOn(client, "cancelTurn").mockResolvedValue(turn);
  open(chat.conversationId);
  const input = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
  publish(saved, [turn]);
  fireEvent.change(input, { target: { value: "keep me" } });
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  await waitFor(() =>
    expect(stop).toHaveBeenCalledExactlyOnceWith(chat.conversationId, turn.turnId),
  );
  publish(saved, [{ ...turn, state: "cancelling" }]);
  expect(input.disabled).toBe(false);
  fireEvent.change(input, { target: { value: "keep me too" } });
  publish(saved, [{ ...turn, state: "stopped", stopReason: "cancelled", finishedAt: now }]);
  expect(input.value).toBe("keep me too");
  expect(screen.getByLabelText("Send message").hasAttribute("disabled")).toBe(false);
  expect(send).not.toHaveBeenCalled();
});

test("typing returns to the composer without interrupting search or shortcuts", async () => {
  open(chat.conversationId);
  const input = await screen.findByLabelText("Message");
  await waitFor(() => expect(document.activeElement).toBe(input));
  input.blur();
  fireEvent.keyDown(document.body, { key: "f", metaKey: true });
  expect(document.activeElement).toBe(document.body);
  fireEvent.keyDown(document.body, { key: "a" });
  expect(document.activeElement).toBe(input);
  input.blur();
  fireEvent.focus(window);
  expect(document.activeElement).toBe(input);
  const search = screen.getByLabelText("Search chats");
  search.focus();
  fireEvent.keyDown(search, { key: "a" });
  publish(chat, [], "daemon_unavailable");
  publish(chat);
  expect(document.activeElement).toBe(search);
});

test("Shift+Enter retains input, Enter sends once and switching fences late progress", async () => {
  const send = vi.spyOn(client, "submitTurn").mockResolvedValue(turn);
  open(chat.conversationId);
  const input = await screen.findByLabelText("Message");
  await waitFor(() => expect(input.hasAttribute("disabled")).toBe(false));
  fireEvent.change(input, { target: { value: "first" } });
  expect(fireEvent.keyDown(input, { key: "Enter", shiftKey: true })).toBe(true);
  expect(send).not.toHaveBeenCalled();
  submit(input);
  await waitFor(() =>
    expect(send).toHaveBeenCalledExactlyOnceWith(
      chat.conversationId,
      expect.any(String),
      "first\nsecond",
    ),
  );
  const live = { ...saved, messages: [pair[0], { ...pair[1], simulated: false, text: "partial" }] };
  publish(live, [
    { ...turn, tools: [{ toolCallId: "a", title: "Read", status: "in_progress", position: 2 }] },
  ]);
  await screen.findByText("partial");
  expect(screen.getByText("Read")).toBeTruthy();
  expect(screen.queryByText("Demo")).toBeNull();
  const late = watchers.get(chat.conversationId)!;
  navigate(chatLink(other.conversationId));
  await screen.findByRole("heading", { name: "Build" });
  act(() =>
    late({
      conversationId: chat.conversationId,
      conversation: live,
      turns: [turn],
      cursor: 2,
      availability: "available",
    }),
  );
  expect(screen.queryByText("partial")).toBeNull();
  vi.mocked(client.getConversation).mockResolvedValue(saved);
  navigate(chatLink(chat.conversationId));
  await screen.findByText(/distinctive ending/);
  expect(screen.getByText("Demo")).toBeTruthy();
  expect(screen.getAllByText("You")).toHaveLength(1);
  expect(send).toHaveBeenCalledOnce();
});

test("Markdown preserves code and breaks without raw HTML, script links or external images", async () => {
  const text =
    "**Bold**\nline\u00b7two\n\n```js\nconst x = 1;\n```\n\n<img src='bad'> ![track](https://bad.example) [link](javascript:alert)";
  vi.mocked(client.getConversation).mockResolvedValue({
    ...chat,
    messages: [{ ...pair[0], text }],
    messageCount: 1,
  });
  open(chat.conversationId);
  expect((await screen.findByText("Bold")).tagName).toBe("STRONG");
  expect(document.querySelector(".chat-text br")).toBeTruthy();
  expect(document.querySelector(".chat-text")?.textContent).toContain("line\u00b7two");
  expect(document.querySelector("pre code .hljs-keyword")?.textContent).toBe("const");
  expect(document.querySelector(".chat-text img, .chat-text a[href^='javascript'] ")).toBeNull();
});

test("uncertain delivery refetches history and never resubmits", async () => {
  const send = vi.spyOn(client, "submitTurn").mockRejectedValue(Error());
  open(chat.conversationId);
  submit(await screen.findByLabelText("Message"));
  await screen.findByText(/Could not confirm delivery/);
  expect(client.listTurns).toHaveBeenCalledWith(chat.conversationId);
  expect(send).toHaveBeenCalledOnce();
});

test("a stale Web send refreshes into a locked thread with the original environment", async () => {
  const send = vi.spyOn(client, "submitTurn").mockImplementation(async () => {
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
    "Host path /app",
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
  if (mode === "external") expect(thread.queryByLabelText("Chat actions")).toBeNull();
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
    publish(record);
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
  const actions = await list.findByLabelText("Chat actions");
  fireEvent.keyDown(actions, { key: "Enter" });
  const menu = await screen.findByRole("menu");
  expect(within(menu).queryByRole("menuitem", { name: "Debug" })).toBeNull();
  fireEvent.keyDown(menu, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(actions));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(update).not.toHaveBeenCalled();
  await choose(list, "Rename");
  fireEvent.change(await screen.findByLabelText("Chat title"), { target: { value: "Manual" } });
  fireEvent.click(screen.getByText("Save title"));
  await thread.findByRole("heading", { name: "Manual" });
  await choose(thread, "Archive");
  await list.findByText("No current chats");
  expect(list.getByLabelText("Filter by status").textContent).toBe("Current");
  vi.spyOn(client, "submitTurn").mockImplementation(async () => {
    record = { ...record, messages: [...pair], messageCount: 2 };
    publish(record, [turn]);
    return turn;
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
test("browsing is local and distinguishes offline, unsupported and provider failures", async () => {
  const submit = vi.spyOn(client, "submitTurn");
  open(chat.conversationId);
  await screen.findByText("Studio");
  expect(screen.getByText("work")).toBeTruthy();
  expect(screen.getByText("Host path /app")).toBeTruthy();
  expect(screen.getByText(/change files.*provider charges/)).toBeTruthy();
  publish(chat, [], "daemon_unavailable");
  expect(screen.getByText(/Host offline/)).toBeTruthy();
  publish(chat, [], "unsupported_daemon");
  expect(screen.getByText(/Upgrade the daemon/)).toBeTruthy();
  publish(saved, [
    {
      ...turn,
      state: "failed",
      failure: "auth_required",
      promptAuthorized: false,
      finishedAt: now,
    },
  ]);
  await screen.findByText(/Provider authentication required/);
  fireEvent.click(screen.getByLabelText("Chat details"));
  expect(within(screen.getByRole("dialog")).getByText(/provider charges/)).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
});
test("permissions show untruncated inert commands and scope and close on Stop in another tab", async () => {
  vi.spyOn(client, "watchDebug").mockReturnValue(() => {});
  const decide = vi.spyOn(client, "decidePermission").mockResolvedValue(turn);
  open(chat.conversationId);
  await screen.findByLabelText("Message");
  const command = "echo " + "x".repeat(3000) + " \u202eend";
  const permissions: Turn["permissions"] = [1, 2].map((n) => ({
    permissionId: crypto.randomUUID(),
    expiresAt: Date.now() + 10000,
    tool: {
      toolCallId: "tool" + n,
      title: "<script>run()</script>",
      command,
      paths: ["![load](https://bad.example)"],
    },
    options: [
      { name: "OK", kind: "allow_always", optionId: "yes" + n },
      { name: "No", kind: "reject_once", optionId: "no" + n },
    ],
  }));
  await openDebug();
  fireEvent.click(screen.getByRole("button", { name: "Chat" }));
  publish(saved, [{ ...turn, state: "awaiting_permission", permissions }]);
  expect(screen.getAllByRole("group", { name: "Permission requested" })).toHaveLength(2);
  expect(screen.getAllByText(/\\u\{202E\}end/)[0].textContent).toContain("x".repeat(3000));
  expect(document.querySelector("fieldset img,fieldset script")).toBeNull();
  expect(screen.getAllByText("Always allow")).toHaveLength(2);
  expect(decide).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByText("Reject once")[1]);
  await waitFor(() =>
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      chat.conversationId,
      turn.turnId,
      permissions[1].permissionId,
      "no2",
    ),
  );
  publish(saved, [{ ...turn, state: "cancelling" }]);
  expect(screen.queryByText("Always allow")).toBeNull();
  expect(screen.getByRole("button", { name: "Stopping…" }).hasAttribute("disabled")).toBe(true);
  publish(saved, [{ ...turn, state: "outcome_unknown", finishedAt: now }]);
  expect(await screen.findByText(/Outcome unknown/)).toBeTruthy();
  for (const [reason, description] of [
    ["refusal", "Agent refused"],
    ["max_tokens", "Token limit"],
    ["max_turn_requests", "Request limit"],
    ["cancelled", "Cancelled by"],
  ] as const) {
    publish(saved, [{ ...turn, state: "stopped", finishedAt: now, stopReason: reason }]);
    await screen.findByText(new RegExp(description));
  }
});
test.each(["confirm", "cancel", "lock"])(
  "a fresh context decision can %s without duplicate bubbles",
  async (action) => {
    const confirm = vi.spyOn(client, "continueTurn").mockResolvedValue(turn);
    const cancel = vi.spyOn(client, "cancelTurn").mockResolvedValue(turn);
    open(chat.conversationId);
    await screen.findByLabelText("Message");
    const pending = { ...pair[0], messageId: crypto.randomUUID(), text: "New request" };
    const history = { ...saved, messages: [...saved.messages, pending], messageCount: 3 };
    const waiting: Turn = {
      ...turn,
      state: "awaiting_context",
      promptAuthorized: false,
      messageIds: [pending.messageId],
      userMessageId: pending.messageId,
    };
    publish(history, [waiting]);
    await screen.findByText(
      "Start a fresh session with the pending message? The chat’s original instructions still apply if set. Earlier messages won’t be sent.",
    );
    expect(screen.getByText("Not sent")).toBeTruthy();
    if (action === "lock") {
      publish(
        { ...history, canSend: false, status: "read-only", readOnlyReason: "runtime_deleted" },
        [{ ...waiting, state: "cancelled_before_send", finishedAt: now }],
      );
      expect(screen.queryByText("Start fresh and send")).toBeNull();
      expect(confirm).not.toHaveBeenCalled();
    } else if (action === "cancel") {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
      publish(history, [{ ...waiting, state: "cancelled_before_send", finishedAt: now }]);
      expect(await screen.findByText(/not sent to the agent/)).toBeTruthy();
    } else {
      fireEvent.click(screen.getByText("Start fresh and send"));
      await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
      publish(history, [
        { ...waiting, state: "running", freshContext: true, promptAuthorized: true },
      ]);
      expect(await screen.findByText("Fresh context starts here")).toBeTruthy();
    }
    expect(screen.getAllByText("New request")).toHaveLength(1);
    expect(screen.getByText("Demo")).toBeTruthy();
  },
);
test("Telegram shows authors and controls without a composer, revokes them on retirement", async () => {
  const thread = { ...saved, source: "telegram", canSend: false, status: "read-only" as const };
  vi.mocked(client.getConversation).mockResolvedValue(thread);
  const audit = {
    conversationId: chat.conversationId,
    agentId: agent.agentId,
    active: true,
    paused: false,
    revision: 1,
    retired: null,
    botId: crypto.randomUUID(),
    username: "example_bot",
    chatId: "-5",
    topicId: "8",
    decisions: [],
    deliveries: [],
    inputs: [
      {
        requestId: turn.requestId,
        messageId: turn.userMessageId,
        senderId: "12",
        sender: "Anna\u00b7B",
        telegramMessageId: "5",
        disposition: "started",
        turnId: turn.turnId,
        originalTurn: null,
        text: "Hello",
      },
    ],
  };
  const load = vi.spyOn(client, "telegramAudit").mockResolvedValue(audit);
  const cancel = vi.spyOn(client, "cancelTurn").mockResolvedValue(turn);
  open(chat.conversationId);
  vi.spyOn(client, "watchDebug").mockReturnValue(() => {});
  await screen.findByText("@example_bot");
  const menu = await openThreadMenu();
  expect(menu.getAllByRole("menuitem")).toHaveLength(1);
  fireEvent.click(menu.getByRole("menuitem", { name: "Debug" }));
  fireEvent.click(screen.getByRole("button", { name: "Chat" }));
  publish(thread, [{ ...turn, state: "awaiting_context" }], "available", [
    { text: "waiting", requestId: crypto.randomUUID() },
  ]);
  expect(await screen.findByText("Anna\u00b7B")).toBeTruthy();
  expect(screen.getByText("started")).toBeTruthy();
  expect(screen.queryByText("12")).toBeNull();
  expect(screen.getByText("Start fresh and send")).toBeTruthy();
  expect(screen.getByLabelText("Message queue")).toBeTruthy();
  expect(screen.queryByLabelText("Message")).toBeNull();
  fireEvent.click(screen.getByText("Stop"));
  expect(cancel).toHaveBeenCalledWith(chat.conversationId, turn.turnId);
  load.mockResolvedValue({ ...audit, active: false, retired: "reset" });
  publish(thread, [turn]);
  await screen.findByText(/Retired/);
  expect(screen.queryByText("Stop")).toBeNull();
});

test.each(["builtin:pi", "pi"])(
  "uses the original %s snapshot after an agent move for warnings and authentication",
  async (runtimeId) => {
    open(chat.conversationId);
    await screen.findByText("Studio");
    const original = { ...saved, snapshot: { ...saved.snapshot, runtimeId } };
    const failed = {
      ...turn,
      state: "failed" as const,
      failure: "auth_required" as const,
      promptAuthorized: false,
      finishedAt: now,
    };
    const builtin = runtimeId === "builtin:pi";
    publish(original, [failed]);
    const warning = builtin
      ? /no native host file tools.*provider charges.*connected services/
      : /change files.*provider charges/;
    expect(await screen.findByText(builtin ? "Built-in" : "pi")).toBeTruthy();
    if (builtin) expect(screen.queryByText(/provider charges/)).toBeNull();
    else expect(screen.getByText(warning)).toBeTruthy();
    expect(screen.queryByText("builtin:pi")).toBeNull();
    publish(
      { ...original, status: "read-only", canSend: false, readOnlyReason: "environment_changed" },
      [failed],
    );
    expect((await screen.findByText(/Provider authentication required/)).textContent).toContain(
      builtin ? "Providers" : "daemon account",
    );
    fireEvent.click(screen.getByLabelText("Chat details"));
    expect(within(await screen.findByRole("dialog")).getByText(warning)).toBeTruthy();
  },
);

test.each(["web", "telegram"])(
  "shows inert one-time MCP choices and revokes them on %s",
  async (source) => {
    const thread = {
      ...saved,
      source,
      canSend: source === "web",
      status: source === "web" ? ("active" as const) : ("read-only" as const),
    };
    vi.mocked(client.getConversation).mockResolvedValue(thread);
    if (source === "telegram")
      vi.spyOn(client, "telegramAudit").mockResolvedValue({
        conversationId: thread.conversationId,
        agentId: agent.agentId,
        active: true,
        paused: false,
        revision: 1,
        retired: null,
        botId: crypto.randomUUID(),
        username: "example_bot",
        chatId: "-5",
        topicId: "8",
        decisions: [],
        deliveries: [],
        inputs: [],
      });
    const decide = vi.spyOn(client, "decidePermission").mockResolvedValue(turn);
    const cancel = vi.spyOn(client, "cancelTurn").mockResolvedValue(turn);
    open(thread.conversationId);
    await screen.findByText(source === "web" ? "Studio" : "@example_bot");
    const permissionId = crypto.randomUUID();
    const activity = { ...mcpCall, mcp: { server: "Team Tasks", remoteTool: "create" } };
    const waiting: Turn = {
      ...turn,
      state: "awaiting_permission",
      tools: [activity],
      permissions: [
        {
          origin: "mcp",
          server: "Team Tasks",
          remoteTool: "create",
          arguments: '{"name":"<img src=x>"}',
          permissionId,
          expiresAt: Date.now() + 60000,
          tool: { toolCallId: permissionId, title: "Team Tasks / create" },
          options: [
            { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
            { optionId: "reject_once", kind: "reject_once", name: "Reject once" },
          ],
        },
      ],
    };
    publish(thread, [{ ...waiting, reconnecting: true }]);
    expect(
      (screen.getByRole("group", { name: "MCP permission requested" }) as HTMLFieldSetElement)
        .disabled,
    ).toBe(true);
    publish(thread, [waiting]);
    expect(screen.getByLabelText("Arguments").textContent).toBe('{"name":"<img src=x>"}');
    expect(document.querySelector("fieldset img")).toBeNull();
    const review = screen.getByRole("group", { name: "MCP permission requested" });
    expect(within(review).getByText("Team Tasks")).toBeTruthy();
    expect(within(review).getByText("create")).toBeTruthy();
    expect(review.contains(screen.getByLabelText("Arguments"))).toBe(true);
    const row = screen.getByText("Pending").parentElement!;
    expect(row.textContent).toBe("Team TaskscreatePending");
    expect(row.classList.contains("self-start")).toBe(true);
    expect(row.querySelector("button, details, [aria-expanded]")).toBeNull();
    expect(review.contains(screen.getByRole("button", { name: "Allow once" }))).toBe(true);
    expect(decide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reject once" }));
    await waitFor(() =>
      expect(decide).toHaveBeenCalledExactlyOnceWith(
        thread.conversationId,
        turn.turnId,
        permissionId,
        "reject_once",
      ),
    );
    publish(thread, [
      {
        ...turn,
        tools: [
          {
            ...activity,
            title: "MCP request declined or expired",
            status: "failed",
          },
        ],
      },
    ]);
    expect(screen.queryByText("Allow once")).toBeNull();
    expect(screen.queryByLabelText("Arguments")).toBeNull();
    expect((await screen.findByText("Declined or expired")).parentElement!.textContent).toBe(
      "Team TaskscreateDeclined or expired",
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Stop" }).hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(cancel).toHaveBeenCalledWith(thread.conversationId, turn.turnId);
  },
);

test("Debug is opt-in and keeps the composer and subscription mounted across keyboard switches", async () => {
  const detach = vi.fn(),
    watch = vi.spyOn(client, "watchDebug").mockReturnValue(detach);
  open(chat.conversationId);
  const input = await screen.findByLabelText("Message");
  fireEvent.change(input, { target: { value: "draft" } });
  expect(watch).not.toHaveBeenCalled();
  const thread = within(screen.getByLabelText("Conversation"));
  expect(thread.queryByRole("button", { name: "Debug" })).toBeNull();
  const trigger = thread.getByRole("button", { name: "Chat actions" });
  const menu = await openThreadMenu();
  expect(menu.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Rename",
    "Archive",
    "Debug",
  ]);
  expect(watch).not.toHaveBeenCalled();
  fireEvent.keyDown(menu.getByRole("menuitem", { name: "Debug" }), { key: "Enter" });
  expect(screen.getByText("Connecting")).toBeTruthy();
  const [id, receive, lost] = watch.mock.calls[0];
  act(() => receive({ type: "status", conversationId: id, sequence: 1, status: "live" }));
  expect(screen.getByText("Waiting for activity")).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("button", { name: "Inspector" }), { key: "ArrowLeft" });
  expect(screen.getByRole("button", { name: "Chat" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByLabelText("Message")).toBe(input);
  expect(watch).toHaveBeenCalledOnce();
  act(lost);
  expect(screen.getByText("Reconnecting")).toBeTruthy();
  act(() =>
    receive({
      type: "status",
      conversationId: id,
      sequence: 1,
      status: "unavailable",
      reason: "daemon_unavailable",
    }),
  );
  fireEvent.click(screen.getByText("Retry Debug"));
  expect(watch).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByLabelText("Close Debug"));
  expect(document.activeElement).toBe(trigger);
  expect(detach).toHaveBeenCalledTimes(2);
  await openDebug();
  const actions = await openThreadMenu();
  fireEvent.click(actions.getByRole("menuitem", { name: "Close Debug" }));
  expect(screen.queryByLabelText("Runtime debug")).toBeNull();
  expect(detach).toHaveBeenCalledTimes(3);
});
test("Debug renders inert JSON, clears locally, and drops late traffic after switching chats", async () => {
  const detach = vi.fn(),
    watch = vi.spyOn(client, "watchDebug").mockReturnValue(detach);
  open(chat.conversationId);
  await openDebug();
  const [id, receive] = watch.mock.calls[0];
  const text = '<img src="https://invalid.example">' + "z".repeat(9000);
  const push = () =>
    receive({
      type: "exchange",
      conversationId: id,
      turnId: turn.turnId,
      sequence: 2,
      record: {
        source: "acp",
        direction: "in",
        operation: "session/update",
        phase: "notification",
        at: Date.now(),
        data: { text, omitted: true, partial: true },
      },
    });
  act(push);
  fireEvent.click(screen.getByText("Fields omitted"));
  expect(document.querySelector("aside pre")?.textContent).toContain("z".repeat(9000));
  expect(document.querySelector("aside img")).toBeNull();
  fireEvent.click(screen.getByText("Clear"));
  expect(screen.queryByText("Partial capture")).toBeNull();
  expect(detach).not.toHaveBeenCalled();
  act(push);
  navigate(chatLink(other.conversationId));
  await waitFor(() => expect(detach).toHaveBeenCalledOnce());
  act(push);
  expect(screen.queryByText("Fields omitted")).toBeNull();
  expect(screen.queryByLabelText("Runtime debug")).toBeNull();
});
