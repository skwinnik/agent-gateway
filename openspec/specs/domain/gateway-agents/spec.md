# domain/gateway-agents Specification

## Purpose

Let operators configure reusable gateway agents and change their environments without losing the audit history of previous conversations.

## Requirements

### Requirement: Manage agents from the dashboard

The dashboard SHALL keep Daemons as its landing page and provide separate Agents and Chats navigation alongside the API reference. The Agents table MUST identify each agent, its daemon, runtime, workspace, availability and chat count. It MUST support search, status filtering and actions to edit, delete, start a chat and view that agent's chats. Selecting an agent's name MUST open its detail page by ID.

#### Scenario: Find a specific assistant

- **WHEN** an operator filters Agents by readiness and searches for a name
- **THEN** matching rows show names and environments without displaying agent IDs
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

### Requirement: Choose an agent's environment

Creation and editing SHALL use modal dialogs with name, daemon, runtime and workspace. The operator MUST choose a configured runtime on the selected daemon and enter an absolute path on that host. Creating or changing a binding MUST NOT run a check, access the workspace or start a program.

#### Scenario: Share a runtime

- **WHEN** the operator creates two agents on one daemon with the same runtime and different workspaces
- **THEN** the agents have distinct persistent IDs and independent chat histories
- **AND** both are available for simulated chats without instructions or provider credentials

#### Scenario: Change hosts during selection

- **WHEN** the operator switches daemons while the first runtime list is loading
- **THEN** the dialog clears the old selection and ignores late results for the previous daemon
- **AND** an offline host, an unsupported host or an empty list explains why a new binding cannot be saved

### Requirement: Keep renames separate from environment changes

A name change alone SHALL update the agent's name across its chats without affecting their permissions. Changing the daemon ID, runtime ID or workspace MUST permanently make all previously writable chats for this agent read-only, including archived ones. The edit dialog MUST warn how many chats would lose write access before saving a changed environment.

#### Scenario: Rename without moving

- **WHEN** the operator edits only the name
- **THEN** the dialog shows no environment warning and the new name appears on both active and read-only chats
- **AND** the chats retain their titles, snapshots and access state

#### Scenario: Move away and back

- **WHEN** the operator changes the workspace and later restores its original value
- **THEN** every chat created before either move remains read-only
- **AND** a new chat uses the current workspace and starts with its own empty history

#### Scenario: Cancel a move

- **WHEN** the operator dismisses the edit dialog after changing the selected runtime
- **THEN** the original binding and chat permissions remain intact

### Requirement: Recover from a lost daemon or runtime

Confirmed deletion of the bound daemon or loss of the runtime as defined by `system/runtime-management-api` SHALL make every affected agent unavailable and permanently close its chats to messages. The operator MUST retain access to history and agent editing. Only an explicit save of a valid replacement binding can restore availability for new chats.

#### Scenario: Repair a missing binding

- **WHEN** the gateway observes a runtime removal and later a runtime appears under the same ID
- **THEN** affected agents stay unavailable and cannot be selected for new chats until the operator explicitly rebinds them
- **AND** rebinding allows new chats while every earlier chat stays read-only

#### Scenario: Lose connectivity temporarily

- **WHEN** a daemon disconnects, changes credentials, reconnects or reports a failed compatibility check
- **THEN** this alone leaves its agents' bindings and all chat permissions intact

### Requirement: Delete an agent and retain history

The dashboard SHALL ask for confirmation with the selected agent and affected chat count. Deletion MUST remove the agent from management and new chat choices, retain its last name for audit and make all its chats permanently read-only. Other agents sharing the runtime MUST remain unaffected.

#### Scenario: Retire an agent with archived chats

- **WHEN** the operator confirms deletion and later opens one of the agent's archived chats
- **THEN** the operator sees the deleted agent's last name, historical environment and intact messages
- **AND** restoring the chat or creating a new agent with the same name cannot enable sending

#### Scenario: Cancel deletion

- **WHEN** the operator dismisses confirmation
- **THEN** the agent and its chats remain unchanged

### Requirement: Configure an agent from its detail page

An agent's page SHALL open **Integrations** by default and offer **Configuration** alongside it. Each tab MUST have a link that restores the selected agent and tab on reload. **Integrations** MUST show that agent's connections as defined in `domain/telegram-gateway` across the available width. **Configuration** MUST show the agent’s name, daemon, runtime and workspace together under **Basics** with an **Edit** action.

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
- **AND** starting a chat and connecting a new bot remain unavailable until the binding is repaired
