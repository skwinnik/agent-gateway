// @vitest-environment happy-dom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, test, expect, vi } from "vite-plus/test";
import { Mcp } from "./mcp";
import { client, ManagementError } from "../client";
import { mcpFixture } from "../catalog/mcp";
import { agentFixtures } from "../catalog/fixtures";
import { integrationsLink, mcpLink } from "../navigation";
afterEach(() => {
  cleanup();
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
function enter(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
function details({ server, catalog } = mcpFixture()) {
  const get = vi.spyOn(client, "getMcpServer").mockResolvedValue(server);
  const tools = vi.spyOn(client, "getMcpTools").mockResolvedValue(catalog);
  render(createElement(Mcp, { id: server.serverId }));
  return { server, catalog, get, tools };
}
test("adds a server with no credentials, keeps OAuth disabled and opens its page", async () => {
  const { server } = mcpFixture();
  vi.spyOn(client, "listMcpServers").mockResolvedValue({ servers: [] });
  const create = vi.spyOn(client, "createMcpServer").mockResolvedValue(server);
  render(createElement(Mcp));
  await screen.findByText("No MCP servers");
  await click("Add server");
  enter("Name", server.name);
  enter("Server URL", server.url);
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Authentication" }), { key: "ArrowDown" });
  const oauth = await screen.findByRole("option", { name: "OAuth" });
  expect(oauth.getAttribute("aria-disabled")).toBe("true");
  fireEvent.keyDown(oauth, { key: "Escape" });
  await click("Save");
  await waitFor(() => expect(location.hash).toBe(mcpLink(server.serverId)));
  expect(create).toHaveBeenCalledWith({
    name: server.name,
    url: server.url,
    auth: "none",
    headers: [],
  });
});
test("lists the connection status independently of saved tool counts", async () => {
  const { server } = mcpFixture();
  const at = server.lastCheck!.at;
  vi.spyOn(client, "listMcpServers").mockResolvedValue({
    servers: [
      { ...server, lastCheck: { at, status: "ok", toolCount: 4 } },
      {
        ...server,
        name: "New",
        serverId: crypto.randomUUID(),
        lastCheck: null,
        freshness: "unloaded",
        toolCount: 0,
      },
      {
        ...server,
        name: "Empty",
        serverId: crypto.randomUUID(),
        lastCheck: { at, status: "ok", toolCount: 0 },
        toolCount: 0,
      },
      {
        ...server,
        name: "Offline",
        serverId: crypto.randomUUID(),
        freshness: "stale",
        lastCheck: { at, status: "timeout", toolCount: null },
      },
    ],
  });
  render(createElement(Mcp));
  const table = within(await screen.findByRole("table", { name: "MCP servers" }));
  expect(table.getAllByRole("columnheader").map((h) => h.textContent)).toEqual([
    "Server",
    "Status",
    "Tools",
  ]);
  expect(table.getByRole("link", { name: server.name }).getAttribute("href")).toBe(
    mcpLink(server.serverId),
  );
  for (const agent of server.agents) expect(table.queryByText(agent.name)).toBeNull();
  const cells = (name: string) =>
    within(table.getByRole("link", { name }).closest("tr")!).getAllByRole("cell");
  const [, checked, tools] = cells(server.name);
  expect(checked.textContent).toBe("Passed");
  expect(table.queryByRole("time")).toBeNull();
  expect(tools.textContent).toBe("3");
  expect(
    cells("New")
      .slice(1)
      .map((cell) => cell.textContent),
  ).toEqual(["Unchecked", "—"]);
  expect(cells("Empty")[2].textContent).toBe("0");
  const [, failed, stale] = cells("Offline");
  expect(failed.textContent).toBe("Failed");
  expect(within(stale).getByText("3")).toBeTruthy();
  expect(within(stale).queryByText("Stale")).toBeNull();
  expect(table.getAllByRole("button", { name: /Stale tool list/ })).toHaveLength(1);
  expect(within(stale).getByRole("button", { name: "Stale tool list for Offline" })).toBeTruthy();
});

test("the stale tools warning explains how to refresh without opening the server", async () => {
  const { server } = mcpFixture();
  vi.spyOn(client, "listMcpServers").mockResolvedValue({
    servers: [{ ...server, freshness: "stale" }],
  });
  render(createElement(Mcp));
  const warning = await screen.findByRole("button", { name: "Stale tool list for Team Tasks" });
  fireEvent.focus(warning);
  const hint = await screen.findByRole("tooltip");
  expect(hint.textContent).toContain("Open the server and choose Refresh tools.");
  expect(warning.getAttribute("aria-describedby")).toBe(hint.id);
  fireEvent.keyDown(warning, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  fireEvent.click(warning);
  expect(await screen.findByRole("tooltip")).toBeTruthy();
  expect(location.hash).toBe("");
});

test("the empty Agents tab offers setup without loading the directory or tools", async () => {
  const { server } = mcpFixture();
  vi.spyOn(client, "getMcpServer").mockResolvedValue({ ...server, agents: [] });
  const list = vi.spyOn(client, "listAgents");
  const tools = vi.spyOn(client, "getMcpTools");
  render(createElement(Mcp, { id: server.serverId, agentsTab: true }));
  expect((await screen.findByRole("link", { name: "Choose an agent" })).getAttribute("href")).toBe(
    "#/agents",
  );
  expect(list).not.toHaveBeenCalled();
  expect(tools).not.toHaveBeenCalled();
});

test("the Agents table disambiguates names and keeps readiness help separate from navigation", async () => {
  const { server } = mcpFixture();
  const { agent, other, host } = agentFixtures();
  server.agents = [agent, other];
  vi.spyOn(client, "getMcpServer").mockResolvedValue(server);
  let finish!: () => void;
  vi.spyOn(client, "listAgents").mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({
            agents: [agent, other, { ...agent, agentId: crypto.randomUUID(), name: "Unrelated" }],
          });
      }),
  );
  render(createElement(Mcp, { id: server.serverId, agentsTab: true, daemons: [host] }));
  await screen.findByText("Loading agents…");
  await act(async () => finish());
  const table = within(await screen.findByRole("table", { name: "Connected agents" }));
  expect(table.queryByText("Unrelated")).toBeNull();
  const first = table.getByRole("link", { name: "Developer (1)" });
  expect(first.getAttribute("href")).toBe(integrationsLink(agent.agentId));
  const second = table.getByRole("link", { name: "Developer (2)" });
  expect(second.getAttribute("href")).toBe(integrationsLink(other.agentId));
  const warning = table.getByRole("button", { name: "Error" });
  fireEvent.focus(warning);
  expect((await screen.findByRole("tooltip")).textContent).toContain("The runtime was removed");
  fireEvent.click(warning);
  expect(location.hash).toBe("");
  second.focus();
  expect(document.activeElement).toBe(second);
  fireEvent.click(table.getByText("Ready"));
  await waitFor(() => expect(location.hash).toBe(integrationsLink(agent.agentId)));
});

test("failed directory reads can be retried and do not block Configure", async () => {
  const { server, catalog } = mcpFixture();
  const { agent } = agentFixtures();
  vi.spyOn(client, "getMcpServer").mockResolvedValue(server);
  vi.spyOn(client, "getMcpTools").mockResolvedValue(catalog);
  vi.spyOn(client, "listAgents")
    .mockRejectedValueOnce(Error())
    .mockRejectedValueOnce(Error())
    .mockResolvedValue({ agents: server.agents.map((entry) => ({ ...agent, ...entry })) });
  const page = (agentsTab: boolean) => createElement(Mcp, { id: server.serverId, agentsTab });
  const view = render(page(true));
  await screen.findByText("Could not load connected agents.");
  view.rerender(page(false));
  await screen.findByText("create_task");
  view.rerender(page(true));
  await click("Retry");
  await screen.findByRole("table", { name: "Connected agents" });
});

test("Configure keeps credentials private and separates the check from the catalog", async () => {
  const fixture = mcpFixture();
  const longName = "X-" + "Team".repeat(12);
  fixture.server.headers.push({ name: longName, hasValue: true });
  fixture.server.lastCheck!.toolCount = 4;
  const { server } = details(fixture);
  const basics = within(await screen.findByRole("region", { name: "Basics" }));
  expect(basics.getByText(server.name)).toBeTruthy();
  expect(basics.getByText(server.url)).toBeTruthy();
  expect(basics.getByText("Bearer token")).toBeTruthy();
  expect(basics.getByText("X-Team").tagName).toBe("CODE");
  expect(basics.getByText(longName).parentElement?.classList.contains("flex-wrap")).toBe(true);
  const header = within(screen.getByRole("banner"));
  expect(header.getByRole("heading", { name: server.name })).toBeTruthy();
  expect(header.getByText("Passed")).toBeTruthy();
  expect(header.getByRole("button", { name: "Check" })).toBeTruthy();
  expect(header.getByRole("button", { name: "Delete server" }).textContent).toBe("");
  expect(header.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(header.queryByText(server.url)).toBeNull();
  expect(screen.queryByRole("time")).toBeNull();
  expect(screen.queryByText("Last check")).toBeNull();
  expect(screen.getByRole("heading", { name: "Tools (3)" })).toBeTruthy();
  expect(screen.queryByText("Planner")).toBeNull();
  fireEvent.click(basics.getByRole("button", { name: "Edit" }));
  expect(screen.getByRole("dialog").textContent).toContain("Developer, Planner");
  for (const label of ["Bearer token", "Header value 1", "Header value 2"]) {
    const field = screen.getByLabelText<HTMLInputElement>(label, { selector: "input" });
    expect(field.type).toBe("password");
    expect(field.value).toBe("");
  }
});

test("checks from Agents update the header without loading Configure", async () => {
  const { server } = mcpFixture();
  const unchecked = { ...server, lastCheck: null, agents: [] };
  const checked = { ...server, agents: [] };
  const get = vi
    .spyOn(client, "getMcpServer")
    .mockResolvedValueOnce(unchecked)
    .mockResolvedValue(checked);
  const tools = vi.spyOn(client, "getMcpTools");
  const check = vi.spyOn(client, "checkMcpServer").mockResolvedValue(checked);
  render(createElement(Mcp, { id: server.serverId, agentsTab: true }));
  const header = within(await screen.findByRole("banner"));
  expect(header.getByText("Unchecked")).toBeTruthy();
  expect(header.getByRole("button", { name: "Delete server" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Basics" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  fireEvent.click(header.getByRole("button", { name: "Check" }));
  await header.findByText("Passed");
  expect(check).toHaveBeenCalledWith(server.serverId, server.revision);
  expect(get).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(server.url)).toBeNull();
  expect(screen.queryByRole("time")).toBeNull();
  expect(tools).not.toHaveBeenCalled();
});

test.each([
  ["check", "stale"],
  ["refresh", "unloaded"],
  [undefined, "stale"],
] as const)(
  "reopens a failed %s with a %s catalog and retries safely",
  async (operation, freshness) => {
    const fixture = mcpFixture();
    fixture.server.freshness = freshness;
    fixture.server.lastCheck = {
      at: new Date().toISOString(),
      status: "timeout",
      operation,
      toolCount: null,
    };
    if (freshness === "unloaded") {
      fixture.catalog.tools = [];
      fixture.server.toolCount = 0;
    }
    const { server } = details(fixture);
    const check = vi.spyOn(client, "checkMcpServer").mockResolvedValue(server);
    const refresh = vi.spyOn(client, "refreshMcpTools").mockResolvedValue(server);
    await click("Retry");
    expect(check).toHaveBeenCalledTimes(operation === "refresh" ? 0 : 1);
    expect(refresh).toHaveBeenCalledTimes(operation === "refresh" ? 1 : 0);
  },
);

test("a failed check retries the check even when the saved catalog is stale", async () => {
  const { server, get, tools } = details();
  let reject!: (e: Error) => void;
  const check = vi
    .spyOn(client, "checkMcpServer")
    .mockResolvedValue(server)
    .mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
  const refresh = vi.spyOn(client, "refreshMcpTools");
  await screen.findByText("create_task");
  get.mockResolvedValueOnce({
    ...server,
    freshness: "stale",
    lastCheck: { at: new Date().toISOString(), status: "timeout", toolCount: null },
  });
  await click("Check");
  expect(screen.getByRole("button", { name: "Checking…" }).hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Refresh tools" }).hasAttribute("disabled")).toBe(true);
  await act(async () => reject(new ManagementError("timeout", "Try again.")));
  await screen.findByText("Failed");
  expect(screen.getByRole("alert").textContent).toContain("Try again.");
  await click("Retry");
  await screen.findByText("Passed");
  expect(check).toHaveBeenCalledTimes(2);
  expect(refresh).not.toHaveBeenCalled();
  expect(tools).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
});
test("checks independently and retries failed refresh with stale tools visible", async () => {
  const { server, get, tools, catalog } = details();
  const check = vi.spyOn(client, "checkMcpServer").mockResolvedValue(server);
  const refresh = vi
    .spyOn(client, "refreshMcpTools")
    .mockRejectedValueOnce(new ManagementError("mcp_auth_failed", "Check token"))
    .mockResolvedValue(server);
  await click("Check");
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  expect(check).toHaveBeenCalledWith(server.serverId, server.revision);
  expect(refresh).not.toHaveBeenCalled();
  get.mockResolvedValueOnce({ ...server, freshness: "stale" });
  await click("Refresh tools");
  const warning = await screen.findByRole("button", { name: "Stale tool list for Team Tasks" });
  expect(screen.getByRole("heading", { name: "Tools (3)" })).toBeTruthy();
  expect(screen.queryByText("Stale")).toBeNull();
  fireEvent.focus(warning);
  expect((await screen.findByRole("tooltip")).textContent).toBe(
    "The list may be out of date. Choose Refresh tools.",
  );
  fireEvent.click(warning);
  expect(refresh).toHaveBeenCalledOnce();
  await screen.findByText("Check token");
  expect(screen.getByText("create_task")).toBeTruthy();
  const catalogRevision = crypto.randomUUID();
  get.mockResolvedValueOnce({ ...server, catalogRevision, toolCount: 0 });
  tools.mockResolvedValueOnce({ ...catalog, catalogRevision, tools: [] });
  await click("Retry");
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
  await screen.findByText("No tools in the saved list.");
  expect(screen.getByRole("heading", { name: "Tools (0)" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Stale tool list/ })).toBeNull();
  expect(screen.queryByRole("tooltip")).toBeNull();
});
test("reviews dependent agents before removing a server", async () => {
  const { server } = details(),
    remove = vi.spyOn(client, "deleteMcpServer").mockResolvedValue(undefined);
  await click("Delete server");
  expect(screen.getByRole("dialog").textContent).toContain("Developer, Planner");
  await click("Cancel");
  expect(remove).not.toHaveBeenCalled();
  await click("Delete server");
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Delete server" }),
  );
  expect(remove).toHaveBeenCalledWith(server.serverId, server.revision);
});

test("reconnect reloads saved settings and keeps an open draft bound to its original revision", async () => {
  const { server, catalog } = mcpFixture();
  const get = vi.spyOn(client, "getMcpServer").mockResolvedValue(server);
  vi.spyOn(client, "getMcpTools").mockResolvedValue(catalog);
  const view = render(createElement(Mcp, { id: server.serverId, live: true }));
  await click("Edit");
  enter("Name", "Draft");
  view.rerender(createElement(Mcp, { id: server.serverId, live: false }));
  expect(screen.getByText("Save").hasAttribute("disabled")).toBe(true);
  get.mockResolvedValue({ ...server, name: "Changed", revision: crypto.randomUUID() });
  view.rerender(createElement(Mcp, { id: server.serverId, live: true }));
  await screen.findByText("Changed", { selector: "h2" });
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Draft");
  await click("Cancel");
  await click("Edit");
  expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Changed");
});
