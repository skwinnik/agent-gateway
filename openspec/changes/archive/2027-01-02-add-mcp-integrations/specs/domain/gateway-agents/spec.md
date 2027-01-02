# Spec Delta

## MODIFIED Requirements

### Requirement: Configure an agent from its detail page

The agent page SHALL offer **Gateways** (default), **Integrations** and **Configuration** in that order. Each tab MUST have a reloadable link for that agent and use the full content width. Gateways MUST show connections from `domain/telegram-gateway` without repeating its title. Integrations MUST show `domain/mcp-integrations` for that agent. Configuration MUST show name, daemon, runtime and workspace under **Basics** with **Edit**.

#### Scenario: Read the compact agent header

- **WHEN** an operator opens any agent tab
- **THEN** the status badge sits beside the agent name when space permits
- **AND** the header omits the daemon and runtime details shown in **Basics**

#### Scenario: Review an agent's integrations and chats

- **WHEN** an operator opens an agent that shares a Telegram bot with another agent
- **THEN** Gateways shows only the selected agent's bot connections and omits the recent chat list
- **AND** Integrations shows only that agent's MCP assignments
- **AND** the chat count in the header opens Chats filtered to that agent
- **AND** opening the page creates no conversation and changes no access

#### Scenario: Manage MCP access for the selected agent

- **WHEN** an operator opens **Integrations** with or without existing assignments
- **THEN** the toolbar offers **Connect** on the right and omits **Manage MCP servers**
- **AND** each connected server name opens that server's **Configure** tab, while **Edit access** and **Disconnect** remain specific to the agent
- **AND** if no server is available to connect, the **Connect** dialog still offers a link to add one under **Integrations > MCP**

#### Scenario: Read tool counts by access level

- **WHEN** an operator views a connected server on **Integrations**
- **THEN** **Disabled**, **Ask** and **Allow** use the same muted labels and semibold counts as the connection summaries on **Gateways**
- **AND** each label stays with its count, including zero, when the summary wraps on narrow screens

#### Scenario: Configure an agent without integrations

- **WHEN** an operator opens an available agent with no connected bots or MCP servers
- **THEN** the empty Gateways tab offers **Connect** with an integration icon and a description independent of any provider
- **AND** the empty Integrations tab independently offers MCP setup and Configuration and New chat remain available without either connection

#### Scenario: Set up Telegram for a new agent

- **WHEN** an operator creates an agent, connects a registered bot under **Gateways** and opens its settings
- **THEN** the new connection offers the saved users, groups and group topics from `domain/telegram-gateway` without requiring another command for an existing entry
- **AND** the operator can add a missing entry from the corresponding dropdown without leaving the agent
- **AND** creating the agent and connecting the bot leave all audiences empty and the connection disabled

#### Scenario: Edit the environment from Configuration

- **WHEN** an operator reloads a link to Configuration and chooses Edit
- **THEN** the existing agent edit dialog opens for that agent and warns about affected chats before saving an environment change
- **AND** a rename alone preserves existing chat permissions, bot connections and MCP assignments

#### Scenario: Inspect an unavailable agent

- **WHEN** an operator opens an agent that lost its runtime or daemon
- **THEN** its configuration, binding repair action, existing connections and chat history remain accessible
- **AND** hovering over, focusing or tapping **Error** in the agent header on any tab explains the loss and how to repair it through **Configuration**, **Edit** and **Rebind**
- **AND** **Configuration** omits the separate binding warning above **Basics**
- **AND** a warning triangle appears only beside an affected **Basics** value. Hovering over, focusing or tapping the triangle reveals the issue. The value itself stays plain text.
- **AND** a removed runtime has its own warning while an online daemon has none
- **AND** a deleted daemon has a deletion warning and the runtime warning explains why the binding is unavailable
- **AND** starting a chat and connecting a new bot remain unavailable until the binding is repaired

#### Scenario: Distinguish an offline daemon from a lost binding

- **WHEN** an operator opens **Configuration** with a valid binding
- **THEN** an offline, pending or unknown daemon has a warning triangle with guidance for that state
- **AND** the runtime remains plain text while its binding is valid
- **AND** inspecting the warning does not run a compatibility check

#### Scenario: Align both tab panels

- **WHEN** an operator switches between the Gateways and Integrations connection panels on a wide screen
- **THEN** both panels and Configuration align with the left and right content edges of the tab bar
- **AND** Connect aligns with the right edge when displayed and each empty connection message is centered across the panel
- **AND** populated connections and the Basics section use the same available width
- **AND** narrowing the page keeps the controls reachable and long workspace paths readable

#### Scenario: Inspect a healthy binding in Basics

- **WHEN** an operator views the Configuration of an agent on an online daemon
- **THEN** the daemon and runtime names appear as plain text with no frames, status dots, warning icons, tooltips or additional focus stops
- **AND** long names remain readable and the two values remain aligned with their field labels

#### Scenario: Preserve agent bookmarks and browser history

- **WHEN** an operator opens a saved agent or bot settings link from before the tab split
- **THEN** Gateways opens with the same agent and selected bot when specified, and existing Configuration links still open Configuration
- **AND** choosing Integrations, reloading and using Back restores the correct tab and selection without changing bot settings or MCP access
