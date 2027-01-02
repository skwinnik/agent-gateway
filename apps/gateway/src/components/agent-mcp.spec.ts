// @vitest-environment happy-dom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, test, expect, vi } from "vite-plus/test";
import { AgentMcp } from "./agent-mcp";
import { client, ManagementError } from "../client";
import { mcpFixture } from "../catalog/mcp";
import type { Catalog } from "../mcp/contract";
import { mcpLink } from "../navigation";
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
function setup(connected = true, registered = true, fixture = mcpFixture()) {
  const { server, catalog, connection } = fixture,
    { agentId } = connection;
  vi.spyOn(client, "listMcpServers").mockResolvedValue({ servers: registered ? [server] : [] });
  vi.spyOn(client, "listMcpConnections").mockResolvedValue({
    connections: connected ? [connection] : [],
  });
  const tools = vi.spyOn(client, "getMcpTools").mockResolvedValue(catalog);
  const view = render(createElement(AgentMcp, { agentId }));
  return { view, server, connection, catalog, tools, agentId };
}
async function choose(name: string, label: string | RegExp) {
  fireEvent.keyDown(await screen.findByRole("combobox", { name }), { key: "ArrowDown" });
  fireEvent.keyDown(await screen.findByRole("option", { name: label }), { key: "Enter" });
}
test.each([true, false])(
  "offers registration instead of duplicate connections (registered %s)",
  async (registered) => {
    setup(registered, registered);
    await screen.findByText(registered ? "Edit access" : "No MCP servers connected");
    expect(screen.queryByRole("link", { name: "Manage MCP servers" })).toBeNull();
    await click("Connect");
    expect(screen.getByText("Add an MCP server").getAttribute("href")).toBe("#/integrations/mcp");
    expect(screen.queryByRole("combobox")).toBeNull();
  },
);
test("pairs access levels with counts and preserves the server name in actions", async () => {
  const fixture = mcpFixture();
  fixture.server.name = "Research · Europe";
  fixture.connection.access[1].level = "allow";
  const { server } = setup(true, true, fixture);
  const card = within(await screen.findByRole("article"));
  expect(card.getByRole("link", { name: server.name }).getAttribute("href")).toBe(
    mcpLink(server.serverId),
  );
  expect(
    card
      .getAllByRole("term")
      .map((term) => [
        term.textContent,
        within(term.parentElement!).getByRole("definition").textContent,
      ]),
  ).toEqual([
    ["Disabled", "1"],
    ["Ask", "0"],
    ["Allow", "2"],
  ]);
  await click("Edit access");
  await screen.findByRole("dialog", { name: "Edit access to Research · Europe" });
  await click("Cancel");
  await click("Disconnect");
  await screen.findByRole("dialog", { name: "Disconnect Research · Europe?" });
});
test("starts disabled, filters descriptions and preserves hidden levels during bulk edits", async () => {
  const { agentId, server, connection } = setup(false);
  const save = vi.spyOn(client, "connectMcp").mockResolvedValue(connection);
  await screen.findByText("No MCP servers connected");
  await click("Connect");
  await choose("MCP server", /Team Tasks/);
  await screen.findByText("create_task");
  expect(screen.getAllByText("Disabled")).toHaveLength(3);
  await choose("Access for create_task", "Allow");
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "issue" } });
  expect(screen.queryByText("create_task")).toBeNull();
  fireEvent.keyDown(screen.getByRole("button", { name: "Set access for 2 matching" }), {
    key: "Enter",
  });
  fireEvent.keyDown(await screen.findByRole("menuitem", { name: "Ask" }), { key: "Enter" });
  await choose("Access for find_tasks", "Disabled");
  await click("Save");
  expect(save).toHaveBeenCalledWith(agentId, {
    serverId: server.serverId,
    serverRevision: server.revision,
    catalogRevision: server.catalogRevision,
    access: [
      { name: "find_tasks", level: "disabled" },
      { name: "read_task", level: "ask" },
      { name: "create_task", level: "allow" },
    ],
  });
});
test("cancels drafts, retains conflicted work and disconnects only the reviewed assignment", async () => {
  const { connection, agentId, server } = setup();
  const save = vi
    .spyOn(client, "editMcpConnection")
    .mockRejectedValue(new ManagementError("mcp_conflict", "Revision changed"));
  const disconnect = vi.spyOn(client, "disconnectMcp").mockResolvedValue(undefined);
  await click("Edit access");
  await choose("Access for create_task", "Allow");
  await click("Cancel");
  expect(save).not.toHaveBeenCalled();
  await click("Edit access");
  expect((await screen.findByLabelText("Access for create_task")).textContent).toContain(
    "Disabled",
  );
  await choose("Access for create_task", "Ask");
  await click("Save");
  await screen.findByText("Revision changed");
  expect(screen.getByLabelText("Access for create_task").textContent).toContain("Ask");
  expect(save).toHaveBeenCalledWith(
    agentId,
    server.serverId,
    expect.objectContaining({ revision: connection.revision }),
  );
  await click("Reload");
  await click("Disconnect");
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Disconnect" }));
  await waitFor(() =>
    expect(disconnect).toHaveBeenCalledExactlyOnceWith(
      agentId,
      server.serverId,
      connection.revision,
    ),
  );
});
test("ignores tool loads after switching agents", async () => {
  const { view, tools, catalog } = setup();
  let finish!: (catalog: Catalog) => void;
  tools.mockReturnValueOnce(
    new Promise<Catalog>((resolve) => {
      finish = resolve;
    }),
  );
  await click("Edit access");
  await waitFor(() => expect(tools).toHaveBeenCalledOnce());
  vi.mocked(client.listMcpConnections).mockResolvedValue({ connections: [] });
  view.rerender(createElement(AgentMcp, { agentId: crypto.randomUUID() }));
  await screen.findByText("No MCP servers connected");
  await act(async () => finish(catalog));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("find_tasks")).toBeNull();
});
