// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { client } from "../client";
import type { Agent, Conversation } from "../resources";
import type { Daemon } from "../contract";
import { Agents } from "./agents";

const host: Daemon = {
  name: "Mac",
  daemonId: crypto.randomUUID(),
  os: "darwin",
  version: "1",
  state: "online",
};
const agent: Agent = {
  name: "Developer",
  agentId: crypto.randomUUID(),
  daemonId: host.daemonId,
  runtimeId: "work",
  workspace: "/app",
  environmentRevision: 1,
  available: true,
  unavailableReason: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  chatCount: 3,
  writableChatCount: 2,
};
const other: Agent = {
  ...agent,
  agentId: crypto.randomUUID(),
  available: false,
  unavailableReason: "runtime_deleted",
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, "", "/");
});
test("duplicate names retain independent IDs, filters, counts and chat actions", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent, other] });
  const conversationId = crypto.randomUUID();
  const start = vi
    .spyOn(client, "createConversation")
    .mockResolvedValue({ conversationId } as Conversation);
  render(createElement(Agents, { daemons: [host] }));
  const row = async (id: string) => within((await screen.findByText(id)).closest("tr")!);
  const unavailable = await row(other.agentId);
  expect(unavailable.getByRole("link", { name: agent.name }).getAttribute("href")).toBe(
    "#/agents/" + other.agentId,
  );
  expect(unavailable.getByRole("button", { name: "New chat" }).hasAttribute("disabled")).toBe(true);
  expect(unavailable.getByText("Unavailable")).toBeTruthy();
  fireEvent.click(screen.getByText("available"));
  expect(screen.queryByText(other.agentId)).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing" } });
  expect(screen.getByText("No matching agents")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "DEV" } });
  const active = await row(agent.agentId);
  expect(active.getByRole("link", { name: agent.name }).getAttribute("href")).toBe(
    "#/agents/" + agent.agentId,
  );
  expect(active.getByRole("link", { name: /3/ }).getAttribute("href")).toBe(
    "#/chats?agentId=" + agent.agentId,
  );
  const newChat = active.getByRole("button", { name: "New chat" });
  expect(newChat.textContent).toBe("");
  expect(newChat.title).toBe("New chat");
  fireEvent.click(newChat);
  await waitFor(() => expect(location.hash).toBe("#/chats/" + conversationId));
  expect(start).toHaveBeenCalledExactlyOnceWith(agent.agentId);
});
test("retry failed reads independently from daemon updates", async () => {
  vi.spyOn(client, "listAgents").mockRejectedValueOnce(Error()).mockResolvedValue({ agents: [] });
  render(createElement(Agents, { daemons: undefined }));
  expect(screen.getByRole("status").querySelector('[data-slot="skeleton"]')).toBeTruthy();
  expect((await screen.findByRole("alert")).textContent).toContain("Could not load agents");
  fireEvent.click(screen.getByText("Retry"));
  expect(await screen.findByText("No agents yet")).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
});

test("selection ignores late lists and blocks invalid paths, empty and offline hosts", async () => {
  const second = { ...host, daemonId: crypto.randomUUID() };
  const offline = { ...host, daemonId: crypto.randomUUID(), state: "offline" as const };
  const list = (runtimeId: string) => ({
    revision: "a".repeat(64),
    runtimes: runtimeId ? [{ runtimeId, command: "test" }] : [],
  });
  let finish!: (value: ReturnType<typeof list>) => void;
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [] });
  vi.spyOn(client, "runtimes")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(list(""))
    .mockResolvedValueOnce(list("current"));
  const create = vi.spyOn(client, "createAgent").mockResolvedValue(agent);
  render(createElement(Agents, { daemons: [host, second, offline] }));
  fireEvent.click(await screen.findByText("Add agent"));
  const change = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  const daemon = screen.getByRole("combobox", { name: "Daemon" });
  const runtime = () => screen.getByRole("combobox", { name: "Runtime" });
  async function chooseHost(id: string) {
    fireEvent.keyDown(daemon, { key: "ArrowDown" });
    const list = within(await screen.findByRole("listbox"));
    fireEvent.click(list.getByRole("option", { name: new RegExp(id) }));
    expect(daemon.title).toContain(id);
  }
  expect(daemon.textContent).toBe("Select a daemon");
  expect(runtime().hasAttribute("disabled")).toBe(true);
  change("Agent name", "A");
  await chooseHost(host.daemonId);
  expect(screen.getByText(/Loading runtimes/)).toBeTruthy();
  expect(screen.queryByLabelText("Runtime")).toBeNull();
  await chooseHost(second.daemonId);
  await screen.findByText(/No runtimes configured/);
  expect(screen.queryByText(/Loading runtimes/)).toBeNull();
  expect(runtime().hasAttribute("disabled")).toBe(true);
  finish(list("stale"));
  await chooseHost(offline.daemonId);
  await screen.findByText(/host is offline/);
  expect(daemon.textContent).toContain("offline");
  await chooseHost(second.daemonId);
  await waitFor(() => expect(runtime().hasAttribute("disabled")).toBe(false));
  expect(runtime().textContent).toBe("Select a runtime");
  fireEvent.keyDown(runtime(), { key: "ArrowDown" });
  const options = within(await screen.findByRole("listbox"));
  expect(options.queryByRole("option", { name: "stale" })).toBeNull();
  fireEvent.click(options.getByRole("option", { name: "current" }));
  expect(runtime().textContent).toBe("current");
  change("Workspace", "relative");
  expect(screen.getByText("Create agent").hasAttribute("disabled")).toBe(true);
  change("Workspace", "/app");
  fireEvent.click(screen.getByText("Create agent"));
  await waitFor(() =>
    expect(create).toHaveBeenCalledExactlyOnceWith({
      name: "A",
      daemonId: second.daemonId,
      runtimeId: "current",
      workspace: "/app",
    }),
  );
});

test("cancel a move or deletion, rename offline and rebind explicitly", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent, other] });
  const list = vi.spyOn(client, "runtimes").mockResolvedValue({
    revision: "a".repeat(64),
    runtimes: [{ runtimeId: "work", command: "test" }],
  });
  const edit = vi.spyOn(client, "editAgent").mockResolvedValue(agent);
  const remove = vi.spyOn(client, "deleteAgent").mockResolvedValue();
  render(createElement(Agents, { daemons: [host] }));
  const open = async (a: Agent, name = "Edit agent") =>
    fireEvent.click(
      within((await screen.findByText(a.agentId)).closest("tr")!).getByRole("button", { name }),
    );
  await open(agent);
  fireEvent.change(screen.getByLabelText("Agent name"), { target: { value: "New" } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(list).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Save changes"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(edit).toHaveBeenCalledExactlyOnceWith(agent.agentId, { name: "New" });
  await open(agent);
  fireEvent.click(screen.getByText("Change environment"));
  expect((await screen.findByRole("combobox", { name: "Runtime" })).textContent).toBe("work");
  fireEvent.change(screen.getByLabelText("Workspace"), { target: { value: "/new" } });
  expect(screen.getByRole("alert").textContent).toContain("2 chats");
  fireEvent.click(screen.getByText("Cancel"));
  expect(edit).toHaveBeenCalledOnce();
  await open(agent, "Delete agent");
  expect(screen.getByText(/2 of 3 chats/)).toBeTruthy();
  fireEvent.click(screen.getByText("Cancel"));
  expect(remove).not.toHaveBeenCalled();
  await open(other);
  fireEvent.click(screen.getByText("Rebind"));
  expect((await screen.findByRole("combobox", { name: "Runtime" })).textContent).toBe("work");
  fireEvent.click(screen.getByText("Rebind agent"));
  await waitFor(() =>
    expect(edit).toHaveBeenLastCalledWith(other.agentId, {
      name: other.name,
      daemonId: other.daemonId,
      runtimeId: "work",
      workspace: "/app",
    }),
  );
});
