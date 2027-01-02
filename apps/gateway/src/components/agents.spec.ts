// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { client } from "../client";
import type { Agent, Conversation } from "../resources";
import { agentFixtures } from "../catalog/fixtures";
import { Agents } from "./agents";

const { host, agent: developer, other } = agentFixtures();
const agent = { ...developer, chatCount: 3, writableChatCount: 2 };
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
  const unavailable = within(await screen.findByRole("row", { name: /Error/ }));
  const table = screen.getByRole("table", { name: "Agents" });
  expect(table.textContent).not.toContain(agent.agentId);
  expect(table.textContent).not.toContain(other.agentId);
  expect(table.textContent).not.toContain(host.daemonId.slice(0, 8));
  expect(unavailable.getByRole("link", { name: agent.name + " (2)" }).getAttribute("href")).toBe(
    "#/agents/" + other.agentId,
  );
  expect(unavailable.getByRole("button", { name: "New chat" }).hasAttribute("disabled")).toBe(true);
  expect(unavailable.getByText("Error")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: other.agentId } });
  expect(screen.getByRole("link", { name: agent.name + " (2)" }).getAttribute("href")).toBe(
    "#/agents/" + other.agentId,
  );
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
  const filters = within(screen.getByRole("group", { name: "Agent status" }));
  fireEvent.click(filters.getByRole("button", { name: "Error" }));
  expect(screen.queryByRole("row", { name: /Ready/ })).toBeNull();
  fireEvent.click(filters.getByRole("button", { name: "Ready" }));
  expect(screen.queryByRole("row", { name: /Error/ })).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing" } });
  expect(screen.getByText("No matching agents")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "DEV" } });
  const active = within(screen.getByRole("row", { name: /Ready/ }));
  expect(active.getByRole("link", { name: agent.name + " (1)" }).getAttribute("href")).toBe(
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
test("the environment shows only daemon and runtime while workspace stays searchable", async () => {
  const workspace = "/srv/workspaces/development/gateway";
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [{ ...agent, workspace }, other] });
  render(createElement(Agents, { daemons: [host] }));
  const table = await screen.findByRole("table", { name: "Agents" });
  expect(table.textContent).not.toContain(workspace);
  expect(table.textContent).not.toContain(other.workspace);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: workspace } });
  const row = within(screen.getByRole("row", { name: /Developer \(1\)/ }));
  expect(row.getByText(host.name)).toBeTruthy();
  expect(row.getByText(agent.runtimeId)).toBeTruthy();
  expect(screen.queryByRole("row", { name: /Developer \(2\)/ })).toBeNull();
});
test("searches by the displayed built-in label and preserves an external pi", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({
    agents: [
      { ...agent, runtimeId: "builtin:pi" },
      { ...other, runtimeId: "pi" },
    ],
  });
  render(createElement(Agents, { daemons: [host] }));
  const table = within(await screen.findByRole("table", { name: "Agents" }));
  expect(table.getByText("pi")).toBeTruthy();
  expect(screen.queryByText("builtin:pi")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Built-in" } });
  expect(table.getByText("Built-in")).toBeTruthy();
  expect(table.queryByText("pi")).toBeNull();
});
test("passive agent cells and the icon follow the name while row actions stay independent", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent, other] });
  render(createElement(Agents, { daemons: [host] }));
  const row = await screen.findByRole("row", { name: /Error/ });
  const name = within(row).getByRole("link", { name: "Developer (2)" });
  const open = vi.fn((event: Event) => event.preventDefault());
  name.addEventListener("click", open);
  const error = within(row).getByRole("button", { name: "Error" });
  fireEvent.click(error);
  const hint = await screen.findByRole("tooltip");
  expect(hint.textContent).toContain("The runtime was removed");
  expect(hint.textContent).toContain("Configuration → Edit → Rebind");
  expect(open).not.toHaveBeenCalled();
  fireEvent.keyDown(error, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  fireEvent.click(name.querySelector("svg")!);
  fireEvent.click(within(row).getByText(host.name));
  fireEvent.click(row);
  expect(open).toHaveBeenCalledTimes(3);
  fireEvent.click(within(row).getByRole("button", { name: "New chat" }));
  for (const action of ["Edit agent", "Delete agent"]) {
    const trigger = within(row).getByRole("button", { name: action });
    trigger.focus();
    fireEvent.click(trigger.querySelector("svg")!);
    fireEvent.click(within(screen.getByRole("dialog")).getByText("Cancel"));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  }
  fireEvent.click(within(row).getByRole("link", { name: /0/ }));
  await waitFor(() => expect(location.hash).toBe("#/chats?agentId=" + other.agentId));
  expect(open).toHaveBeenCalledTimes(3);
  const ready = within(screen.getByRole("row", { name: /Ready/ }));
  expect(ready.queryByRole("button", { name: "Ready" })).toBeNull();
  expect(ready.getByText("Ready").classList.contains("@max-3xl:badge-frame")).toBe(true);
  fireEvent.click(ready.getByText("Ready"));
  await waitFor(() => expect(location.hash).toBe("#/agents/" + agent.agentId));
});
test("the Not ready filter follows the daemon without treating a disconnect as binding loss", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent, other] });
  const view = render(createElement(Agents, { daemons: [{ ...host, state: "offline" }] }));
  const filters = within(await screen.findByRole("group", { name: "Agent status" }));
  fireEvent.click(filters.getByRole("button", { name: "Not ready" }));
  const row = within(screen.getByRole("row", { name: /Not ready/ }));
  expect(row.getByText("Not ready").classList.contains("whitespace-nowrap")).toBe(true);
  const badge = row.getByRole("button", { name: "Not ready" });
  fireEvent.focus(badge);
  const hint = await screen.findByRole("tooltip");
  expect(hint.textContent).toContain("The daemon is offline");
  expect(hint.textContent).toContain("Reconnect");
  expect(hint.textContent).not.toContain("Rebind");
  expect(row.getByRole("button", { name: "New chat" }).hasAttribute("disabled")).toBe(false);
  expect(screen.queryByRole("row", { name: /Error/ })).toBeNull();
  view.rerender(createElement(Agents, { daemons: [host] }));
  await screen.findByText("No matching agents");
  expect(screen.queryByRole("tooltip")).toBeNull();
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
  async function chooseHost(name: string) {
    fireEvent.keyDown(daemon, { key: "ArrowDown" });
    const list = within(await screen.findByRole("listbox"));
    for (const option of list.getAllByRole("option"))
      expect(option.textContent).not.toMatch(/[0-9a-f]{8}-/);
    fireEvent.click(list.getByRole("option", { name }));
    expect(daemon.title.replace("\n", " ")).toBe(name);
  }
  expect(daemon.textContent).toBe("Select a daemon");
  expect(runtime().hasAttribute("disabled")).toBe(true);
  change("Agent name", "A");
  await chooseHost("Build Mac (1) online");
  expect(screen.getByText(/Loading runtimes/)).toBeTruthy();
  expect(screen.queryByLabelText("Runtime")).toBeNull();
  await chooseHost("Build Mac (2) online");
  await screen.findByText(/No runtimes configured/);
  expect(screen.queryByText(/Loading runtimes/)).toBeNull();
  expect(runtime().hasAttribute("disabled")).toBe(true);
  finish(list("stale"));
  await chooseHost("Build Mac (3) offline");
  await screen.findByText(/host is offline/);
  expect(daemon.textContent).toBe("Build Mac (3)");
  await chooseHost("Build Mac (2) online");
  await waitFor(() => expect(runtime().hasAttribute("disabled")).toBe(false));
  expect(runtime().textContent).toBe("Select a runtime");
  fireEvent.keyDown(runtime(), { key: "ArrowDown" });
  const options = within(await screen.findByRole("listbox"));
  expect(options.queryByRole("option", { name: "stale" })).toBeNull();
  fireEvent.click(options.getByRole("option", { name: "current" }));
  expect(runtime().textContent).toBe("current");
  const picker = screen.getByRole("combobox", { name: "Workspace" });
  expect(picker.textContent).toBe("None");
  expect(picker.hasAttribute("title")).toBe(false);
  expect(screen.queryByLabelText("Host path")).toBeNull();
  await selectValue("Workspace", "Host path");
  expect(screen.getByText("Create agent").hasAttribute("disabled")).toBe(true);
  change("Host path", "relative");
  const workspace = screen.getByLabelText("Host path");
  expect(workspace.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
  expect(screen.getByText("Create agent").hasAttribute("disabled")).toBe(true);
  change("Host path", "/app");
  expect(workspace.hasAttribute("aria-describedby")).toBe(false);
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
  const open = async (a: Agent, name = "Edit agent") => {
    const row = await screen.findByRole("row", { name: a.available ? /Ready/ : /Error/ });
    fireEvent.click(within(row).getByRole("button", { name }));
    const dialog = screen.getByRole("dialog");
    if (name === "Delete agent") expect(dialog.textContent).toContain(a.agentId);
    else expect(dialog.textContent).not.toContain(a.agentId);
  };
  await open(agent);
  fireEvent.change(screen.getByLabelText("Agent name"), { target: { value: "New" } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(list).toHaveBeenCalledExactlyOnceWith(host.daemonId, "runtimes.list", {});
  fireEvent.click(screen.getByText("Save changes"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(edit).toHaveBeenCalledExactlyOnceWith(agent.agentId, { name: "New" });
  await open(agent);
  fireEvent.click(screen.getByText("Change environment"));
  expect((await screen.findByRole("combobox", { name: "Runtime" })).textContent).toBe("work");
  fireEvent.change(screen.getByLabelText("Host path"), { target: { value: "/new" } });
  expect(screen.getByRole("alert").textContent).toContain("2 chats");
  fireEvent.click(screen.getByText("Cancel"));
  expect(edit).toHaveBeenCalledOnce();
  await open(agent, "Delete agent");
  const review = screen.getByRole("dialog");
  expect(within(review).getByText(agent.name)).toBeTruthy();
  expect(within(review).getByText(agent.agentId)).toBeTruthy();
  expect(review.textContent).toContain("unavailable for new chats. Chat history stays in Chats.");
  expect(review.textContent).toContain("2 of 3 chats will become permanently read-only");
  expect(review.textContent).not.toContain("Telegram");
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

import { studio, keys, local, piRuntime, selection } from "../catalog/providers";
async function selectValue(label: string, value: string) {
  const trigger = await screen.findByRole("combobox", { name: label });
  await waitFor(() => expect(trigger.hasAttribute("disabled")).toBe(false));
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: value }));
}
test("editing a saved host path to None warns once and drops the old path", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [agent] });
  vi.spyOn(client, "runtimes").mockResolvedValue({
    revision: "a".repeat(64),
    runtimes: [{ runtimeId: "work", command: "test" }],
  });
  const edit = vi.spyOn(client, "editAgent").mockResolvedValue(agent);
  render(createElement(Agents, { daemons: [host] }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit agent" }));
  fireEvent.click(screen.getByText("Change environment"));
  await screen.findByRole("combobox", { name: "Runtime" });
  expect(screen.getByLabelText<HTMLInputElement>("Host path").value).toBe(agent.workspace);
  await selectValue("Workspace", "None");
  expect(screen.queryByLabelText("Host path")).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("2 chats");
  expect(screen.getByRole("dialog").textContent).not.toMatch(/scratch|\/app/i);
  fireEvent.click(screen.getByText("Save changes"));
  await waitFor(() =>
    expect(edit).toHaveBeenCalledExactlyOnceWith(agent.agentId, {
      name: agent.name,
      daemonId: agent.daemonId,
      runtimeId: "work",
      workspace: "scratch",
    }),
  );
});

test("Pi clears dependent choices and accepts a manual model ID and no key", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [] });
  vi.spyOn(client, "runtimes").mockResolvedValue({
    revision: "a".repeat(64),
    runtimes: [piRuntime, { runtimeId: "pi", command: "external" }],
  });
  vi.spyOn(client, "listProviders").mockResolvedValue({ providers: [studio, local] });
  vi.spyOn(client, "listProviderKeys").mockResolvedValue({ keys });
  const create = vi.spyOn(client, "createAgent").mockResolvedValue(agent);
  render(createElement(Agents, { daemons: [host] }));
  fireEvent.click(await screen.findByText("Add agent"));
  const models = vi.spyOn(client, "listProviderModels").mockRejectedValue(new Error("unavailable"));
  const change = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  change("Agent name", "Pi");
  await selectValue("Daemon", "Build Mac online");
  await selectValue("Runtime", "Built-in");
  expect(screen.getByRole("combobox", { name: "Workspace" }).textContent).toBe("None");
  expect(screen.queryByLabelText("Host path")).toBeNull();
  await selectValue("Workspace", "Host path");
  change("Host path", "scratch");
  expect(screen.getByRole("alert").textContent).toMatch(/absolute path/);
  change("Host path", "/project");
  expect(screen.getByRole("dialog").textContent).not.toMatch(/private workspace/);
  await selectValue("Provider", "Studio");
  await selectValue("Key", "Work");
  fireEvent.click(await screen.findByText("Enter ID manually"));
  change("Model ID", "manual");
  await selectValue("Provider", "Local");
  expect(screen.queryByLabelText("Key")).toBeNull();
  expect(screen.queryByText(/No key required/)).toBeNull();
  expect(models).toHaveBeenLastCalledWith(local.providerId, {
    daemonId: host.daemonId,
    keyId: null,
  });
  expect(await screen.findByText("Could not load models.")).toBeTruthy();
  fireEvent.click(screen.getByText("Enter ID manually"));
  expect(screen.getByLabelText<HTMLInputElement>("Model ID").value).toBe("");
  change("Model ID", "no-key-model");
  expect(screen.getByText("Create agent").hasAttribute("disabled")).toBe(false);
  await selectValue("Provider", "Studio");
  expect(screen.getByRole("combobox", { name: "Key" }).textContent).toBe("Select a key");
  await selectValue("Runtime", "pi");
  expect(screen.queryByLabelText("Provider")).toBeNull();
  expect(models).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText<HTMLInputElement>("Host path").value).toBe("/project");
  await selectValue("Workspace", "None");
  expect(screen.queryByLabelText("Host path")).toBeNull();
  await selectValue("Workspace", "Host path");
  expect(screen.getByLabelText<HTMLInputElement>("Host path").value).toBe("");
  change("Host path", "invalid");
  await selectValue("Workspace", "None");
  expect(screen.queryByRole("alert")).toBeNull();
  await selectValue("Runtime", "Built-in");
  expect(screen.getByRole("combobox", { name: "Provider" }).textContent).toBe("Select a provider");
  await selectValue("Provider", "Local");
  await selectValue("Instruction mode", "Replace");
  change("Instructions", "Answer\nbriefly.");
  fireEvent.click(await screen.findByText("Enter ID manually"));
  change("Model ID", "private-model");
  fireEvent.click(screen.getByText("Create agent"));
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith({
      name: "Pi",
      daemonId: host.daemonId,
      runtimeId: "builtin:pi",
      workspace: "scratch",
      modelSelection: { providerId: local.providerId, keyId: null, model: "private-model" },
      instructions: { text: "Answer\nbriefly.", mode: "replace" },
    }),
  );
});
test.each(["unknown", "context", "append", "both"])(
  "instruction editor reports %s support without automatic checks",
  async (support) => {
    const instructions = { mode: "append" as const, text: "Original" };
    vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [{ ...agent, instructions }] });
    const list = vi
      .spyOn(client, "runtimes")
      .mockResolvedValueOnce({
        revision: "a".repeat(64),
        runtimes: [
          {
            runtimeId: agent.runtimeId,
            command: "external",
            lastCheck:
              support === "unknown"
                ? undefined
                : {
                    status: "passed",
                    instructionModes:
                      support === "context"
                        ? []
                        : support === "append"
                          ? ["append"]
                          : ["append", "replace"],
                  },
          },
        ],
      })
      .mockResolvedValue({
        runtimeId: agent.runtimeId,
        revision: "a".repeat(64),
        check: { protocolVersion: 1, capabilities: [], instructionModes: ["append"] },
      });
    const edit = vi.spyOn(client, "editAgent").mockResolvedValue(agent);
    render(createElement(Agents, { daemons: [host] }));
    fireEvent.click(await screen.findByLabelText("Edit agent"));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    if (support === "unknown") {
      fireEvent.click(await screen.findByText("Check"));
      expect(list).toHaveBeenCalledTimes(2);
    }
    if (support === "context") {
      await screen.findByText(/as context/);
      expect(screen.queryByLabelText("Instruction mode")).toBeNull();
    } else {
      const mode = await screen.findByRole("combobox", { name: "Instruction mode" });
      expect(mode.textContent).toBe("Append");
      fireEvent.keyDown(mode, { key: "ArrowDown" });
      const option = await screen.findByRole("option", { name: /Replace/ });
      expect(option.hasAttribute("data-disabled")).toBe(support !== "both");
      fireEvent.keyDown(option, { key: "Escape" });
    }
    fireEvent.change(screen.getByLabelText("Instructions"), { target: { value: "" } });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByText("Save changes"));
    await waitFor(() =>
      expect(edit).toHaveBeenCalledWith(agent.agentId, { name: agent.name, instructions: null }),
    );
  },
);
test("changes a Pi key without rebinding or locking chats", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({
    agents: [{ ...agent, runtimeId: "builtin:pi", modelSelection: selection }],
  });
  vi.spyOn(client, "listProviders").mockResolvedValue({ providers: [studio] });
  vi.spyOn(client, "listProviderKeys").mockResolvedValue({ keys });
  vi.spyOn(client, "runtimes").mockResolvedValue({
    revision: "a".repeat(64),
    runtimes: [piRuntime],
  });
  const edit = vi.spyOn(client, "editAgent").mockResolvedValue(agent);
  render(createElement(Agents, { daemons: [host] }));
  fireEvent.click(await screen.findByLabelText("Edit agent"));
  const lookup = vi
    .spyOn(client, "listProviderModels")
    .mockResolvedValue({ models: ["different"] });
  expect(screen.getByRole("combobox", { name: "Model" }).textContent).toBe(selection.model);
  await selectValue("Key", "Personal");
  expect(lookup).toHaveBeenCalledExactlyOnceWith(studio.providerId, {
    daemonId: host.daemonId,
    keyId: keys[1].keyId,
  });
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByText("Save changes"));
  await waitFor(() =>
    expect(edit).toHaveBeenCalledWith(agent.agentId, {
      name: agent.name,
      modelSelection: { ...selection, keyId: keys[1].keyId },
    }),
  );
});

function pendingModels() {
  let resolve!: (value: { models: string[] }) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<{ models: string[] }>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
test("selects an exact Pi model ID without typing or accepting stale choices", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({ agents: [] });
  vi.spyOn(client, "runtimes").mockResolvedValue({
    revision: "a".repeat(64),
    runtimes: [piRuntime],
  });
  vi.spyOn(client, "listProviders").mockResolvedValue({ providers: [studio, local] });
  vi.spyOn(client, "listProviderKeys").mockResolvedValue({ keys });
  const first = pendingModels();
  const second = pendingModels();
  const models = vi
    .spyOn(client, "listProviderModels")
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockResolvedValue({ models: ["Team/chat:latest", "other"] });
  const create = vi.spyOn(client, "createAgent").mockResolvedValue(agent);
  render(createElement(Agents, { daemons: [host] }));
  fireEvent.click(await screen.findByText("Add agent"));
  fireEvent.change(screen.getByLabelText("Agent name"), { target: { value: "Pi" } });
  await selectValue("Daemon", "Build Mac online");
  await selectValue("Runtime", "Built-in");
  await selectValue("Provider", "Studio");
  expect(models).not.toHaveBeenCalled();
  await selectValue("Key", "Work");
  expect(screen.getByRole("combobox", { name: "Model" }).hasAttribute("disabled")).toBe(true);
  await selectValue("Key", "Personal");
  await selectValue("Key", "Work");
  expect(models).toHaveBeenCalledTimes(3);
  first.resolve({ models: ["stale"] });
  second.reject(Error("late"));
  expect(screen.getByText("Create agent").hasAttribute("disabled")).toBe(true);
  await selectValue("Model", "Team/chat:latest");
  fireEvent.click(screen.getByText("Create agent"));
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        modelSelection: { ...selection, model: "Team/chat:latest" },
      }),
    ),
  );
});

test("refresh, retry and manual entry retain an unlisted ID without an automatic lookup", async () => {
  vi.spyOn(client, "listAgents").mockResolvedValue({
    agents: [{ ...agent, runtimeId: "builtin:pi", modelSelection: selection }],
  });
  vi.spyOn(client, "listProviders").mockResolvedValue({ providers: [studio] });
  vi.spyOn(client, "listProviderKeys").mockResolvedValue({ keys });
  vi.spyOn(client, "runtimes").mockResolvedValue({
    revision: "a".repeat(64),
    runtimes: [piRuntime],
  });
  const retry = pendingModels();
  const models = vi
    .spyOn(client, "listProviderModels")
    .mockResolvedValueOnce({ models: [] })
    .mockRejectedValueOnce(Error("private"))
    .mockReturnValueOnce(retry.promise);
  const edit = vi.spyOn(client, "editAgent").mockResolvedValue(agent);
  render(createElement(Agents, { daemons: [host] }));
  fireEvent.click(await screen.findByLabelText("Edit agent"));
  const refresh = await screen.findByLabelText("Refresh models");
  await waitFor(() => expect(refresh.hasAttribute("disabled")).toBe(false));
  expect(models).not.toHaveBeenCalled();
  fireEvent.click(refresh);
  expect(await screen.findByText("No models returned.")).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Model" }).textContent).toBe(selection.model);
  fireEvent.click(refresh);
  fireEvent.click(await screen.findByText("Retry"));
  fireEvent.click(screen.getByText("Enter ID manually"));
  fireEvent.change(screen.getByLabelText("Model ID"), { target: { value: "custom-id" } });
  retry.resolve({ models: ["different"] });
  fireEvent.click(screen.getByText("Choose from list"));
  const combo = screen.getByRole("combobox", { name: "Model" });
  await waitFor(() => expect(combo.hasAttribute("disabled")).toBe(false));
  expect(combo.textContent).toBe("custom-id");
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByText("Save changes"));
  await waitFor(() =>
    expect(edit).toHaveBeenCalledWith(agent.agentId, {
      name: agent.name,
      modelSelection: { ...selection, model: "custom-id" },
    }),
  );
});
