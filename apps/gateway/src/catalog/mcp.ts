import type { McpServer, Catalog, Connection } from "../mcp/contract";
import { fixtureId, agentFixtures } from "./fixtures";
import type { Scenario } from "./session";
import { ManagementError } from "../client-errors";

export function mcpFixture() {
  const { agent } = agentFixtures();
  const tools: Catalog["tools"] = [
    ["find_tasks", "Search open and closed issues"],
    ["read_task", "Read an issue by ID"],
    ["create_task", "Create a task"],
  ].map(([name, description]) => ({ name, description, inputSchema: { type: "object" } }));
  const server: McpServer = {
    name: "Team Tasks",
    serverId: fixtureId(601),
    revision: fixtureId(602),
    catalogRevision: fixtureId(603),
    url: "https://tasks.example.test/mcp",
    auth: "bearer",
    hasToken: true,
    headers: [{ name: "X-Team", hasValue: true }],
    agents: [
      { agentId: agent.agentId, name: agent.name },
      { agentId: fixtureId(605), name: "Planner" },
    ],
    toolCount: tools.length,
    freshness: "current",
    lastCheck: {
      status: "ok",
      toolCount: tools.length,
      at: "2026-03-10T09:30:18.000Z",
    },
  };
  const catalog: Catalog = {
    serverId: server.serverId,
    catalogRevision: server.catalogRevision,
    freshness: server.freshness,
    tools,
  };
  const connection: Connection = {
    agentId: agent.agentId,
    serverId: server.serverId,
    revision: fixtureId(606),
    serverRevision: server.revision,
    catalogRevision: server.catalogRevision,
    access: tools.map(({ name }, i) => ({
      name,
      level: i === 0 ? "allow" : i === 1 ? "ask" : "disabled",
    })),
  };
  return { server, catalog, connection };
}

export function mcpResponses(
  variant: "empty" | "conflict" | "connected" = "connected",
  fixture?: ReturnType<typeof mcpFixture> & { servers: McpServer[]; agents: McpServer["agents"] },
): NonNullable<Scenario["responses"]> {
  const { server, connection, catalog } = fixture ?? mcpFixture();
  const { agent } = agentFixtures();
  const servers = fixture?.servers ?? [server];
  const agents = fixture?.agents ?? [agent];
  if (!fixture)
    server.agents = variant === "empty" ? [] : [{ agentId: agent.agentId, name: agent.name }];
  const access = new Map<string, Connection["access"]>();
  const findServer = (id: string) => servers.find((s) => s.serverId === id)!;
  function read(agentId: string, item: McpServer): Connection {
    const saved = access.get(agentId + item.serverId) ?? connection.access;
    return {
      ...connection,
      agentId,
      serverId: item.serverId,
      serverRevision: item.revision,
      catalogRevision: item.catalogRevision,
      access: catalog.tools
        .slice(0, item.toolCount)
        .map(({ name }) => saved.find((a) => a.name === name) ?? { name, level: "disabled" }),
    };
  }
  let conflict = variant === "conflict";
  return {
    listMcpServers: () => ({ servers }),
    getMcpServer: findServer,
    getMcpTools: () => catalog,
    listMcpConnections: (agentId) => ({
      connections: servers
        .filter((s) => s.agents.some((a) => a.agentId === agentId))
        .map((s) => read(agentId, s)),
    }),
    connectMcp: (agentId, input) => {
      const item = findServer(input.serverId);
      const name = agents.find((a) => a.agentId === agentId)?.name ?? agent.name;
      item.agents.push({ agentId, name });
      access.set(agentId + item.serverId, input.access);
      return read(agentId, item);
    },
    editMcpConnection: (agentId, id, input) => {
      if (conflict) {
        conflict = false;
        throw new ManagementError(
          "mcp_conflict",
          "Settings changed. Reload and review your changes.",
        );
      }
      access.set(agentId + id, input.access);
      return read(agentId, findServer(id));
    },
    disconnectMcp: (agentId, id) => {
      const item = findServer(id);
      access.delete(agentId + id);
      item.agents = item.agents.filter((a) => a.agentId !== agentId);
    },
  };
}
