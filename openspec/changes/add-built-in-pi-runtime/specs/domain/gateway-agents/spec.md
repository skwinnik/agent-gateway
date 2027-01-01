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
- **AND** Configuration and Edit agent show Host path and the saved absolute path after reload

#### Scenario: Switch back to None

- **WHEN** the operator switches from **Host path** to **None**
- **THEN** the path field and its validation disappear and the submitted choice contains no stale path
- **AND** changing the saved mode or host path triggers the existing warning about chats that will become read-only

#### Scenario: Choose Pi on a new daemon

- **WHEN** an operator chooses the built-in Pi entry
- **THEN** the form offers provider, key and model selection with either workspace choice
- **AND** Configuration shows the saved workspace choice and model selection without any secret values

## ADDED Requirements

### Requirement: Select one model and credential per Pi agent

Only built-in Pi agents SHALL offer model settings from `domain/model-providers`. Operators MUST select a provider, a named key belonging to it when authentication requires one, and a model ID. Changing providers MUST clear the key selection. No-key mode MUST require no key. External agents MUST retain their own provider setup.

#### Scenario: Split usage by agent

- **WHEN** two agents share Pi on the same host and select different keys for one endpoint
- **THEN** each uses its own selected key even while the other is active
- **AND** changing one selection affects that agent's subsequent turns without locking chats

#### Scenario: Leave Pi

- **WHEN** an operator switches to an external runtime while editing an agent
- **THEN** model settings disappear and the external binding receives no Pi credentials
- **AND** the usual confirmation for an environment change still applies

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
