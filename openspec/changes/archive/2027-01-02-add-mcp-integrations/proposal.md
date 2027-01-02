# Proposal

## Why

Operators want to use one MCP account across agents while controlling which actions each agent can take. Gateway already routes conversations and approvals, but it cannot supply those tools to external ACP programs or its built-in Pi runtime.

## What Changes

- Add **Integrations > MCP** for managing remote Streamable HTTP servers. List each server, its connection status and saved tool count. Check connectivity from the server header. Open **Configure** to review the URL and authentication or refresh tools. Open **Agents** to see who uses the server.
- Give each server one shared credential configuration. Offer None, Bearer token and Custom headers, allow additional headers and show OAuth disabled. Place **Add header** below the header fields in both MCP and Providers.
- Rename the agent's current **Integrations** tab to **Gateways** and keep Telegram links working. Add a separate **Integrations** tab for connecting saved servers, searching tools, changing access individually or in bulk and disconnecting a server.
- Default each tool to **Disabled**, including new tools after refresh. **Ask** requires a decision for each call in Chats or through existing Telegram review rules. **Allow** skips Gateway review. Enforce current access on every invocation, including in older chats.
- Supply scoped tools to Pi and external ACP sessions. Keep MCP credentials on Gateway, preserve chat history on access changes and keep agents without enabled tools working with existing daemons.

## Capabilities

### New Capabilities

- `domain/mcp-integrations` covers shared servers, discovery, agent assignments and tool access decisions.
- `system/mcp-management-api` covers server and assignment resources, protected settings, checks and catalog refresh.
- `system/mcp-tool-execution` covers remote tool discovery, session catalogs, authorization and delivery of calls and results.

### Modified Capabilities

- `domain/dashboard-layout` adds MCP navigation, clarifies how to present distinct values and aligns header editors across Providers and MCP.
- `domain/gateway-agents` splits the agent detail tabs, keeps Integrations focused on the selected agent and preserves existing links.
- `domain/telegram-gateway` moves agent-side bot workflows to Gateways.
- `domain/agent-chats` clarifies built-in tool access and one-time MCP reviews.
- `system/dashboard-catalog` includes the new and renamed dashboard states.
- `system/daemon-connection` negotiates MCP support and scopes tool traffic to live execution.
- `system/acp-sessions` replaces the unconditional empty MCP list at session setup and recovery.
- `system/pi-runtime` replaces the zero-tool restriction with support for Gateway tools while retaining host isolation.
- `system/turn-api` exposes one-time MCP choices alongside runtime permission requests.
- `system/telegram-delivery` carries protected MCP reviews through the existing decision flow.

## Impact

Operators can share one server across Web and Telegram agents and rotate its credentials once. Existing bot assignments, chat identities and provider selections remain intact. Agents with enabled tools need an upgraded daemon and a compatible runtime. OAuth, operator-supplied local server commands, MCP resources and prompts are outside this release.

Operators manage shared servers from the sidebar and follow a server's **Agents** table to individual tool choices. The agent's **Integrations** toolbar keeps **Connect** and omits the redundant **Manage MCP servers** link. Each connected server shows tool counts by access level using the same typography as the counts on **Gateways**. Provider forms follow the same field order as MCP when adding headers.

Changes span Gateway storage, dashboard, OpenAPI and execution in `apps/gateway`, daemon session setup and bundled Pi in `apps/daemon`, versioned messages in `packages/protocol`, MCP transport dependencies and packaging. Update `docs/architecture.md`. Add `public-docs/mcp.md` and update `public-docs/overview.md`, `public-docs/agents.md`, `public-docs/providers.md`, `public-docs/telegram.md`, `public-docs/chats.md`, `public-docs/runtimes.md`, `public-docs/daemon-setup.md` and `public-docs/management-api.md`.
