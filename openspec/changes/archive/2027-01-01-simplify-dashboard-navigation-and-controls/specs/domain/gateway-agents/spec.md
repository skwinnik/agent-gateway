# Spec Delta

## MODIFIED Requirements

### Requirement: Manage agents from the dashboard

The dashboard SHALL open on Daemons and offer separate Agents, Chats and API reference links. The Agents table MUST show each agent, daemon, runtime, availability and chat count. It MUST support search, including by hidden workspace path, status filtering and actions to edit, delete, start a chat and view that agent's chats. Selecting the name or a passive part of the row MUST open that agent's details by ID.

#### Scenario: Find a specific assistant

- **WHEN** an operator filters Agents by readiness and searches for a name
- **THEN** matching rows show agent names and only the daemon and runtime in **Environment**, without displaying agent IDs or workspace paths
- **AND** searching by agent ID selects the matching row even when names repeat
- **AND** the filter and single-line badges distinguish a valid binding on an online daemon (**Ready**), a valid binding without an online daemon (**Not ready**) and a lost binding (**Error**)
- **AND** choosing a chat count opens Chats filtered to the selected agent, with archived chats accessible under the same filter

#### Scenario: Start a test from the table

- **WHEN** the operator chooses New chat on an available agent
- **THEN** the dashboard uses that agent for the new Web conversation defined in `domain/agent-chats`

#### Scenario: Open one of two agents with the same name

- **WHEN** an operator selects the second agent's name
- **THEN** its header shows the selected agent's name, readiness, daemon and runtime without the agent ID
- **AND** the chat count, New chat and delete actions target only that agent

#### Scenario: Open an agent from a compact row

- **WHEN** an operator views the Agents table on desktop or mobile
- **THEN** each name has an agent icon in the position reserved for an avatar
- **AND** selecting the icon, environment, **Ready** badge or row whitespace opens the same agent as activating its name by keyboard
- **AND** two matching names remain distinguishable and lead to different IDs

#### Scenario: Inspect agent readiness

- **WHEN** an operator hovers over, focuses or taps a status other than **Ready** in the Agents table or agent header
- **THEN** a tooltip explains the cause and the next step without navigating or changing the filter
- **AND** **Not ready** distinguishes an offline daemon, a pending first connection and an unknown daemon state
- **AND** **Error** identifies the missing binding and directs the operator to repair it
- **AND** **Ready** has no tooltip or separate keyboard stop

#### Scenario: Use a row action independently

- **WHEN** the operator selects the chat count, New chat, Edit, Delete or another interactive target inside a row
- **THEN** only that target's action can run and the agent detail page does not open
- **AND** pressing a disabled control does nothing

### Requirement: Delete an agent and retain history

The dashboard SHALL ask for confirmation with the selected agent, affected chat count and a concise explanation of the effect on new chats and history. Deletion MUST remove the agent from management and new chat choices, retain its last name for audit and make all its chats permanently read-only. Other agents sharing the runtime MUST remain unaffected.

#### Scenario: Retire an agent with archived chats

- **WHEN** the operator confirms deletion and later opens one of the agent's archived chats
- **THEN** the operator sees the deleted agent's last name, historical environment and intact messages
- **AND** restoring the chat or creating a new agent with the same name cannot enable sending

#### Scenario: Cancel deletion

- **WHEN** the operator dismisses confirmation
- **THEN** the agent and its chats remain unchanged

#### Scenario: Review the consequences of deletion

- **WHEN** the operator starts deletion from the list or agent details
- **THEN** the confirmation identifies the agent by name and ID, explains that new chats will be unavailable and history will remain, and shows how many chats will permanently become read-only
- **AND** the description omits the Telegram assignment explanation
- **AND** retained connections still follow `domain/telegram-gateway`

### Requirement: Configure an agent from its detail page

An agent's page SHALL open **Integrations** by default and offer **Configuration** alongside it. Each tab MUST have a link that restores the selected agent and tab on reload. Both panels MUST use the full available content width. **Integrations** MUST show that agent's connections as defined in `domain/telegram-gateway` without repeating the tab title. **Configuration** MUST show the agent’s name, daemon, runtime and workspace together under **Basics** with an **Edit** action.

#### Scenario: Review an agent's integrations and chats

- **WHEN** an operator opens an agent that shares a Telegram bot with another agent
- **THEN** the tab shows only the selected agent's connections and omits the recent chat list
- **AND** the chat count in the header opens Chats filtered to that agent
- **AND** opening the page creates no conversation and changes no access

#### Scenario: Configure an agent without integrations

- **WHEN** an operator opens an available agent with no connected bots
- **THEN** the empty Integrations tab offers **Connect** with an integration icon and a description independent of any provider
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
- **AND** hovering over, focusing or tapping **Error** in the agent header on either tab explains the loss and how to repair it through **Configuration**, **Edit** and **Rebind**
- **AND** **Configuration** omits the separate binding warning above **Basics**
- **AND** **Basics** shows a dot beside each daemon and runtime value, with status text in tooltips accessible by hover, keyboard focus and tap
- **AND** a removed runtime reports **Removed** while the daemon retains its own status
- **AND** a deleted daemon reports **Deleted** and the runtime reports **Unavailable**
- **AND** starting a chat and connecting a new bot remain unavailable until the binding is repaired

#### Scenario: Distinguish an offline daemon from a lost binding

- **WHEN** an operator opens **Configuration** with a valid binding
- **THEN** the daemon tooltip in **Basics** shows its reported state or **Unknown** if no matching snapshot is available
- **AND** the runtime tooltip shows **Bound** even while the daemon is offline
- **AND** the runtime status describes the saved binding without implying that the program passed a compatibility check

#### Scenario: Align both tab panels

- **WHEN** an operator opens Integrations on a wide screen and then switches to Configuration
- **THEN** both panels align with the left and right content edges of the tab bar
- **AND** Connect aligns with the right edge when displayed and the empty integration message is centered across the panel
- **AND** populated connections and the Basics section use the same available width
- **AND** narrowing the page keeps the controls reachable and long workspace paths readable
