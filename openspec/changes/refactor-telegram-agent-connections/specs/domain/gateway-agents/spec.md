# Spec Delta

## MODIFIED Requirements

### Requirement: Manage agents from the dashboard

The dashboard SHALL keep Daemons as its landing page and provide separate Agents and Chats navigation alongside the API reference. The Agents table MUST identify each agent, its daemon, runtime, workspace, availability and chat count. It MUST support search, status filtering and actions to edit, delete, start a chat and view that agent's chats. Selecting an agent's name MUST open its detail page by ID.

#### Scenario: Find a specific assistant

- **WHEN** an operator filters Agents by availability and searches for a name
- **THEN** matching rows distinguish agents by ID even when names repeat
- **AND** choosing a chat count opens Chats filtered to the selected agent, with archived chats accessible under the same filter

#### Scenario: Start a test from the table

- **WHEN** the operator chooses New chat on an available agent
- **THEN** the dashboard uses that agent for the new Web conversation defined in `domain/agent-chats`

#### Scenario: Open one of two agents with the same name

- **WHEN** an operator selects the second agent's name
- **THEN** its page identifies that agent by name, ID, availability, daemon and runtime
- **AND** the chat count, New chat and delete actions target only that agent

## ADDED Requirements

### Requirement: Configure an agent from its detail page

An agent's page SHALL open **Integrations** by default and offer **Configuration** alongside it. Each tab MUST have a link that restores the selected agent and tab on reload. **Integrations** MUST show that agent's connections as defined in `domain/telegram-gateway` and recent chats. **Configuration** MUST show the agent's name, daemon, runtime and workspace with an **Edit** action.

#### Scenario: Review an agent's integrations and chats

- **WHEN** an operator opens an agent that shares a Telegram bot with another agent
- **THEN** the page shows only the selected agent's connections and recent chats, most recent first
- **AND** the operator can open a listed conversation or view Chats filtered to that agent
- **AND** opening the page creates no conversation and changes no access

#### Scenario: Configure an agent without integrations

- **WHEN** an operator opens an available agent with no connected bots
- **THEN** the empty Integrations tab offers bot setup and still shows the agent's recent chats
- **AND** Configuration and New chat remain available without a Telegram connection

#### Scenario: Set up Telegram for a new agent

- **WHEN** an operator creates an agent, connects a registered bot under **Integrations** and opens its settings
- **THEN** the new connection offers the saved users, groups and group topics from `domain/telegram-gateway` without requiring another command for an existing entry
- **AND** the operator can add a missing entry from the corresponding dropdown without leaving the agent
- **AND** creating the agent and connecting the bot leave all audiences empty and the connection disabled

#### Scenario: Edit the environment from Configuration

- **WHEN** an operator reloads a link to Configuration and chooses Edit
- **THEN** the existing agent edit dialog opens for that agent and warns about affected chats before saving an environment change
- **AND** a rename alone preserves existing chat permissions and bot connections

#### Scenario: Inspect an unavailable agent

- **WHEN** an operator opens an agent that lost its runtime or daemon
- **THEN** its configuration, binding repair action, existing connections and chat history remain accessible
- **AND** starting a chat and connecting a new bot remain unavailable until the binding is repaired
