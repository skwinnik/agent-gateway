# domain/mcp-integrations Specification

## Purpose

Let operators share one MCP server configuration across agents while deciding independently which tools each agent can use and which calls require review.

## Requirements

### Requirement: Manage a shared MCP server

**Integrations > MCP** SHALL let operators list, add, inspect, edit and remove named Streamable HTTP servers by URL. Each server MUST own one credential configuration. Its details MUST separate **Configure** from **Agents**. Registering a server MUST grant no agent access.

#### Scenario: Scan the server list

- **WHEN** an operator opens a populated list at desktop or mobile width
- **THEN** its only columns are **Server**, **Status** and **Tools**, with the server name and URL identifying the destination
- **AND** **Status** shows **Passed**, **Failed** or **Unchecked** using the inline badge from Daemons without a check time
- **AND** only **Tools** shows the saved count, distinguishes an unloaded catalog from zero tools and offers a warning icon with refresh guidance for a stale list
- **AND** inspecting the warning by hover, keyboard or tap leaves the list open
- **AND** the list contains no connected agent names or links

#### Scenario: Register before creating an agent

- **WHEN** an operator opens an empty MCP page and adds a server
- **THEN** the saved entry is available after reload without an agent, daemon or chat
- **AND** opening it distinguishes an unchecked server from a successful check with zero tools

#### Scenario: Connect through an authenticating proxy

- **WHEN** the operator opens the authentication selector
- **THEN** None, Bearer token and Custom headers are selectable and OAuth is visible but disabled
- **AND** the operator can supply multiple headers, including additional headers alongside Bearer authentication
- **AND** selecting None requires no credential and OAuth starts no sign-in flow

#### Scenario: Rotate a shared credential

- **WHEN** two agents use the same server and the operator replaces its token
- **THEN** both agents' subsequent calls use the replacement, with each agent retaining its own tool choices
- **AND** the operator sees the affected agents and can open their integrations without seeing any saved token or header value

#### Scenario: Remove a shared server

- **WHEN** an operator chooses to remove a server in use
- **THEN** confirmation identifies its connected agents and warns that their access will end
- **AND** cancelling preserves everything while confirmation removes the server, credentials and its assignments without deleting any agents or chat history

### Requirement: Inspect a server and its connected agents

Opening a server SHALL show **Configure** by default. **Agents** MUST present a table of connected agents following the bot detail view in `domain/telegram-gateway`. Each tab MUST have a reloadable link. Switching tabs MUST preserve the server identity and leave all assignments unchanged.

#### Scenario: Review the configuration

- **WHEN** an operator opens an existing server link
- **THEN** the header on both tabs shows the status beside the server name, a **Check** button and an icon-only button named **Delete server**
- **AND** the details omit the check time and show connection failure guidance and retry below the header
- **AND** only **Configure** offers **Edit** in a **Basics** section matching agent configuration, with the name, server URL, authentication method and any header names without revealing saved secrets
- **AND** the tools section contains the saved count and **Refresh tools**
- **AND** the **Agents** tab lists connections separately from the configuration

#### Scenario: Follow an agent from a shared server

- **WHEN** an operator opens **Agents** on a server with several connections
- **THEN** each row identifies one connected agent by its icon, disambiguated name and readiness, with no row management actions
- **AND** inspecting a readiness warning leaves the table open, while activating the row or its name opens that agent's **Integrations** tab
- **AND** Back and reload restore the server's **Agents** tab without repeating the configuration panel

#### Scenario: Inspect a server with no connections

- **WHEN** an operator opens **Agents** on a server with no connected agents
- **THEN** an empty state offers a link to choose an agent without creating a connection

### Requirement: Check a server and review changes to its tools

Operators SHALL be able to test a connection and refresh a server's catalog without running a tool. **Check** MUST update the saved check result and time without replacing the saved catalog. A successful **Refresh tools** MUST publish the available tool names and descriptions. Access MUST start at **Disabled** for every newly discovered tool on every assignment, even after a bulk change.

#### Scenario: Check without refreshing

- **WHEN** a server with three saved tools reports four during a successful connection check
- **THEN** the header shows **Passed** and the operator stays on the current tab
- **AND** **Tools** still shows three until a successful refresh publishes the new catalog

#### Scenario: Refresh a changing catalog

- **WHEN** the refreshed list retains `read`, adds `write` and drops `delete`
- **THEN** each agent keeps its own choice for unchanged `read`, starts with `write` disabled and immediately loses access to `delete`
- **AND** if `delete` returns after a later refresh it starts disabled again

#### Scenario: Recover from failed discovery

- **WHEN** a refresh fails after a successful check
- **THEN** the operator sees the failure, a retry action and the last known catalog identified as stale
- **AND** the failure alone neither clears saved choices nor represents an empty catalog as confirmed

### Requirement: Assign servers to agents independently

An agent's **Integrations** tab SHALL offer **Connect** for saved MCP servers, editing and disconnecting. Each agent can use multiple servers with one assignment per agent and server. The operator MUST be able to change access without selecting credentials, changing the environment or locking existing chats.

#### Scenario: Connect the first server

- **WHEN** an operator opens Connect with no registered servers
- **THEN** a link leads to **Integrations > MCP** to add one
- **AND** returning and choosing a server opens a draft with all tools disabled until the operator explicitly changes and saves their access

#### Scenario: Share a server across runtimes

- **WHEN** an operator connects a server already used by a Built-in agent to an external agent
- **THEN** the external agent inherits no access from the first agent and neither agent can connect the same entry twice
- **AND** disconnecting the external agent leaves the shared entry and the Built-in agent's access intact

#### Scenario: Search and edit several tools

- **WHEN** an operator filters tools by name or description and sets the matching tools to Ask in bulk
- **THEN** the action identifies its scope and count, preserves hidden tools and allows individual overrides
- **AND** cancelling discards the draft while saving persists the reviewed choices across reloads

### Requirement: Decide access to individual tools

Each tool on an assignment SHALL have exactly one level. **Disabled** hides the tool and forbids its use. **Ask** requires explicit approval for each invocation. **Allow** permits use without a Gateway prompt. These choices MUST apply to Web and Telegram conversations for that agent. Runtime approval rules remain independent.

#### Scenario: Review repeated invocations

- **WHEN** an agent requests the same Ask tool twice, even with identical arguments
- **THEN** approval for the first invocation cannot authorize the second
- **AND** denial, expiry or Stop prevents execution of the pending operation without changing the saved level

#### Scenario: Change access while a conversation is open

- **WHEN** an operator lowers Allow to Ask, disables a tool or disconnects the server
- **THEN** the next attempt in an existing session requires review or is denied according to the new policy, even if the agent cached the original catalog
- **AND** existing history, the current chat's instructions and its write access are preserved

#### Scenario: Add access after a chat has started

- **WHEN** the operator enables a tool after session setup
- **THEN** the next new or restored session receives the current selection
- **AND** the dashboard explains when an already running program may need a new chat to discover additional tools
