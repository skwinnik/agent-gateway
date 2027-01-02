# domain/gateway-agents Specification

## Purpose

Let operators configure reusable gateway agents and change their environments without losing the audit history of previous conversations.

## Requirements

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

### Requirement: Choose an agent's environment

Creation and editing SHALL use modal dialogs with name, daemon, a runtime listed on that host and a **Workspace** selector. Every daemon MUST offer **None** and **Host path** for both Pi and external runtimes. New agents MUST default to **None**. Only **Host path** requires an absolute path on the selected daemon. Creating or changing a binding MUST NOT run a check, access the workspace or start a program.

#### Scenario: Share a runtime

- **WHEN** the operator creates two agents on one daemon with the same external runtime and different workspaces
- **THEN** the agents have distinct persistent IDs and independent chat histories
- **AND** both are available for simulated chats without instructions or provider credentials

#### Scenario: Change hosts during selection

- **WHEN** the operator switches daemons while the first runtime list is loading
- **THEN** the dialog clears the old selection and ignores late results for the previous daemon
- **AND** an offline host, an unsupported host or an empty list explains why a new binding cannot be saved

#### Scenario: Leave Workspace set to None

- **WHEN** an operator selects Pi or an external program on any daemon in Add agent
- **THEN** Workspace shows **None** without a path field, hint or tooltip
- **AND** after saving, Configuration and Edit agent display only **None** as the workspace value

#### Scenario: Choose Host path

- **WHEN** the operator selects Host path for either runtime kind
- **THEN** a required path field appears and a blank or relative path prevents saving
- **AND** after reload the **Workspace** row in Configuration shows only the full saved absolute path, wrapping as needed
- **AND** Edit agent retains the **Host path** choice and the saved path field

#### Scenario: Switch back to None

- **WHEN** the operator switches from **Host path** to **None**
- **THEN** the path field and its validation disappear and the submitted choice contains no stale path
- **AND** changing the saved mode or host path triggers the existing warning about chats that will become read-only

#### Scenario: Choose Pi on a new daemon

- **WHEN** an operator chooses the built-in Pi entry
- **THEN** the form offers provider, key and model selection with either workspace choice
- **AND** Configuration shows the saved workspace choice and model selection without any secret values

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

### Requirement: Select one model and credential per Pi agent

Only built-in Pi agents SHALL offer model settings from `domain/model-providers`. Operators MUST select a provider, a named key belonging to it when authentication requires one, and a model ID. Changing providers MUST clear the key and model. No-key mode MUST require no key. External agents MUST retain their own provider setup.

#### Scenario: Split usage by agent

- **WHEN** two agents share Pi on the same host and select different keys for one endpoint
- **THEN** each uses its own selected key even while the other is active
- **AND** changing one selection affects that agent's subsequent turns without locking chats

#### Scenario: Leave Pi

- **WHEN** an operator switches to an external runtime while editing an agent
- **THEN** model settings disappear and the external binding receives no Pi credentials
- **AND** the usual confirmation for an environment change still applies

### Requirement: Choose a Pi model from the provider

Add agent and Edit agent SHALL load model choices through `system/model-provider-api` when the operator selects a provider with no key or chooses the required key. Operators MUST be able to refresh the list, select an ID or enter one manually. The form MUST NOT select a model automatically or require a successful lookup to save a valid ID.

#### Scenario: Choose a model without typing

- **WHEN** an operator selects a provider that requires a key and then selects one of its keys
- **THEN** the form waits for the key before loading and shows the returned IDs for the selected daemon, provider and key
- **AND** choosing a model and saving stores its exact ID as `modelSelection.model` and shows it in Configuration

#### Scenario: Choose a provider without a key

- **WHEN** the operator selects a no-key provider for Pi
- **THEN** model choices load immediately without a key field or a request for credentials

#### Scenario: Change the selection during a lookup

- **WHEN** the daemon, runtime, provider or key changes while models are loading
- **THEN** the previous choices disappear and late results and errors cannot affect the new selection
- **AND** changing only the key retains the current model ID while loading the new key's choices

#### Scenario: Keep an unlisted model

- **WHEN** an operator opens Edit agent for a saved Pi selection
- **THEN** the form shows the saved ID without contacting the provider
- **AND** refreshing the list keeps the ID visible and usable even if absent from the result
- **AND** the operator can keep it, select a listed model or enter another ID without changing the environment

#### Scenario: Recover from an empty or unavailable list

- **WHEN** the list is empty, the daemon cannot list models or the provider request fails
- **THEN** the form distinguishes an empty list from a failed lookup and offers manual entry and a retry
- **AND** neither a failure nor a later successful retry overwrites an ID entered by the operator

### Requirement: Edit optional instructions for any runtime

Every agent SHALL offer a multiline Instructions field in Configuration. The editor MUST use the selected runtime's reported support to communicate available delivery modes. An operator MUST be able to save or clear instructions without modifying the environment, interrupting a turn or seeing warnings, prompts or badges about existing chats.

#### Scenario: Choose a supported mode

- **WHEN** the runtime supports replacing system instructions
- **THEN** Append and Replace are both selectable with Append as the initial default
- **AND** on an Append-only runtime Replace is disabled and identified as unsupported

#### Scenario: Configure a runtime without system prompt support

- **WHEN** the runtime advertises neither mode
- **THEN** the field stays editable and a short explanation of context delivery replaces the mode selector
- **AND** the operator does not have to choose a fallback mode

#### Scenario: Inspect unverified support

- **WHEN** an external runtime has no current successful check
- **THEN** the editor distinguishes unknown support from known absence and offers an explicit check when online
- **AND** opening the editor starts no program and makes no assumption that Replace is supported
