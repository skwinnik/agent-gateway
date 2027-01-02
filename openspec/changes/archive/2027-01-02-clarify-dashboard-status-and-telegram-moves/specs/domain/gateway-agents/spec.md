# Spec Delta

## MODIFIED Requirements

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

### Requirement: Configure an agent from its detail page

An agent's page SHALL open **Integrations** by default and offer **Configuration** alongside it. Each tab MUST have a link that restores the selected agent and tab on reload. Both panels MUST use the full available content width. **Integrations** MUST show that agent's connections as defined in `domain/telegram-gateway` without repeating the tab title. **Configuration** MUST show the agent’s name, daemon, runtime and workspace together under **Basics** with an **Edit** action.

#### Scenario: Read the compact agent header

- **WHEN** an operator opens either agent tab
- **THEN** the status badge sits beside the agent name when space permits
- **AND** the header omits the daemon and runtime details shown in **Basics**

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

- **WHEN** an operator opens Integrations on a wide screen and then switches to Configuration
- **THEN** both panels align with the left and right content edges of the tab bar
- **AND** Connect aligns with the right edge when displayed and the empty integration message is centered across the panel
- **AND** populated connections and the Basics section use the same available width
- **AND** narrowing the page keeps the controls reachable and long workspace paths readable

#### Scenario: Inspect a healthy binding in Basics

- **WHEN** an operator views the Configuration of an agent on an online daemon
- **THEN** the daemon and runtime names appear as plain text with no frames, status dots, warning icons, tooltips or additional focus stops
- **AND** long names remain readable and the two values remain aligned with their field labels
