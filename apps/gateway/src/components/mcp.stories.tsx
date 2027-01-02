import { fireEvent, within } from "@testing-library/dom";
import { mcpFixture, mcpResponses } from "../catalog/mcp";
import { agentFixtures, fixtureId } from "../catalog/fixtures";
import { page } from "../catalog/page";
import type { Scenario } from "../catalog/session";
import { ManagementError } from "../client-errors";
import { links, mcpLink } from "../navigation";
import type { McpServer } from "../mcp/contract";

export default { title: "Pages/MCP" };
const route = links.mcp.href;
const { serverId } = mcpFixture().server;
const details = mcpLink(serverId);
const agentsTab = mcpLink(serverId, "agents");
type State =
  | "empty"
  | "retry"
  | "failed"
  | "stale"
  | "populated"
  | "unloaded"
  | "zero"
  | "custom"
  | "list"
  | "no-agents"
  | "agents-retry";
function data(state: State = "populated"): Scenario {
  const fixture = mcpFixture();
  const { server, catalog, connection } = fixture;
  const { agent, other, host } = agentFixtures();
  const agents = [agent, { ...other, ...server.agents[1] }];
  const servers: McpServer[] = state === "empty" ? [] : [server];
  let retry = state === "retry";
  let retryAgents = state === "agents-retry";
  if (state === "no-agents") server.agents = [];
  if (state === "list") {
    const unused = { ...server, headers: [], auth: "none" as const, hasToken: false };
    servers.push(
      {
        ...unused,
        agents: [],
        serverId: fixtureId(610),
        name: "Release notes",
        url: "https://releases.example.test/mcp",
        lastCheck: {
          at: server.lastCheck!.at,
          operation: "refresh",
          status: "mcp_unavailable",
          toolCount: null,
        },
        freshness: "stale",
      },
      {
        ...unused,
        agents: [],
        serverId: fixtureId(611),
        name: "Support",
        url: "https://support.example.test/mcp",
        lastCheck: null,
        freshness: "unloaded",
        toolCount: 0,
      },
      {
        ...unused,
        agents: [],
        serverId: fixtureId(612),
        name: "Analytics",
        url: "https://analytics.example.test/mcp",
        lastCheck: {
          at: server.lastCheck!.at,
          status: "ok",
          toolCount: 0,
        },
        toolCount: 0,
      },
    );
  }
  if (state === "custom") {
    server.auth = "custom";
    server.hasToken = false;
    server.headers.push({ name: "X-Project", hasValue: true });
  }
  if (state === "stale" || state === "failed") {
    server.lastCheck = {
      at: server.lastCheck!.at,
      operation: state === "failed" ? "check" : "refresh",
      status: state === "failed" ? "mcp_auth_failed" : "mcp_unavailable",
      toolCount: null,
    };
    if (state === "stale") server.freshness = "stale";
  }
  if (state === "unloaded" || state === "zero") {
    server.toolCount = 0;
    connection.access = [];
    if (state === "unloaded") {
      server.freshness = "unloaded";
      server.lastCheck = null;
    } else {
      catalog.tools = [];
      server.lastCheck!.toolCount = 0;
    }
  }
  function lookup(id: string) {
    const item = servers.find((s) => s.serverId === id);
    if (!item) throw new ManagementError("mcp_server_not_found", "Server removed.");
    return item;
  }
  function check(id: string, operation: "check" | "refresh") {
    const item = lookup(id);
    item.lastCheck = {
      at: new Date().toISOString(),
      operation,
      status: "ok",
      toolCount: catalog.tools.length,
    };
    return item;
  }
  return {
    daemons: [host],
    responses: {
      ...mcpResponses("connected", { ...fixture, servers, agents }),
      listAgents: () => {
        if (retryAgents) {
          retryAgents = false;
          throw Error("Agent directory unavailable");
        }
        return { agents };
      },
      getAgent: (agentId) => agents.find((a) => a.agentId === agentId)!,
      listMcpServers: () => {
        if (retry) {
          retry = false;
          throw Error("Offline");
        }
        return { servers };
      },
      getMcpServer: lookup,
      getMcpTools: (id) => ({
        ...catalog,
        catalogRevision: lookup(id).catalogRevision,
        serverId: id,
        freshness: lookup(id).freshness,
        tools: lookup(id).toolCount ? catalog.tools : [],
      }),
      checkMcpServer: (id) => check(id, "check"),
      refreshMcpTools: (id) => {
        const current = check(id, "refresh");
        current.toolCount = catalog.tools.length;
        current.freshness = "current";
        current.catalogRevision = crypto.randomUUID();
        return current;
      },
      deleteMcpServer: (id) => {
        servers.splice(servers.indexOf(lookup(id)), 1);
      },
      createMcpServer: ({ name, url, auth, headers }) => {
        const created: McpServer = {
          ...server,
          serverId: crypto.randomUUID(),
          name,
          url,
          auth,
          headers: (headers ?? []).map((h) => ({ name: h.name, hasValue: true })),
          hasToken: auth === "bearer",
          lastCheck: null,
          agents: [],
          toolCount: 0,
          freshness: "unloaded",
        };
        servers.push(created);
        return created;
      },
      editMcpServer: (id, { name, url, auth, headers }) => {
        const item = lookup(id);
        if (name) item.name = name;
        if (url) item.url = url;
        if (auth) {
          item.auth = auth;
          item.hasToken = auth === "bearer";
        }
        if (headers) item.headers = headers.map((h) => ({ name: h.name, hasValue: true }));
        return item;
      },
    },
  };
}
export const Loading = page({ route, data: () => ({ ...data(), pending: "listMcpServers" }) });
export const Empty = page({ route, data: () => data("empty") });
export const Populated = page({ route, data: () => data("list") });
export const Retry = page({ route, data: () => data("retry") });
export const Details = page({ route: details, data });
export const ConnectedAgents = page({ route: agentsTab, data });
export const EmptyAgents = page({ route: agentsTab, data: () => data("no-agents") });
export const AgentsRetry = page({ route: agentsTab, data: () => data("agents-retry") });
export const LoadingAgents = page({
  route: agentsTab,
  data: () => ({ ...data(), pending: "listAgents" }),
});
export const Unchecked = page({ route: details, data: () => data("unloaded") });
export const NoTools = page({ route: details, data: () => data("zero") });
export const FailedCheck = page({ route: details, data: () => data("failed") });
export const StaleRefresh = page({ route: details, data: () => data("stale") });
function form(
  action: "Add server" | "Edit" | "Delete server",
  state: State = "populated",
  oauth = false,
) {
  return page({
    route: action === "Add server" ? route : details,
    data: () => data(state),
    async prepare() {
      const view = within(document.body);
      (await view.findByRole("button", { name: action })).click();
      await view.findByRole("dialog");
      if (oauth) {
        fireEvent.keyDown(await view.findByRole("combobox", { name: "Authentication" }), {
          key: "ArrowDown",
        });
        await view.findByRole("option", { name: "OAuth" });
      }
    },
  });
}
export const NoAuthentication = form("Add server");
export const BearerToken = form("Edit");
export const CustomHeaders = form("Edit", "custom");
export const DisabledOAuth = form("Add server", "empty", true);
export const DeleteWithAgents = form("Delete server");
export const Disconnected = page({
  route: details,
  data,
  backend: "Disconnected",
  async prepare() {
    await within(document.body).findByText("create_task");
  },
});
