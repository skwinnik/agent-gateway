# Spec Delta

## MODIFIED Requirements

### Requirement: Check and manage runtimes from daemon details

The daemon detail page SHALL show configured runtimes in a table with runtime, command, status and action columns. Each runtime MUST have one check button showing a colored marker and **Ready**, **Error** or **Unknown**, with a tooltip explaining the result. Only editable runtimes SHALL offer labelled pencil and trash icon buttons to the right of the status. **Check all** and **Refresh** MUST remain separate actions.

#### Scenario: Navigate from daemon details

- **WHEN** an operator selects a daemon with configured runtimes
- **THEN** one toolbar contains **Configured runtimes**, its count, **Check all**, **Refresh** and **Add runtime**
- **AND** the toolbar omits the host name, connection badge and separate back button
- **AND** **Daemons** in the breadcrumb returns to the host list
- **AND** an offline, pending or disconnected host still shows why runtime controls are unavailable

#### Scenario: Inspect the latest result without launching a program

- **WHEN** an operator inspects the status button by hover, keyboard focus or touch inspection
- **THEN** the tooltip explains ACP v1 compatibility for **Ready**, the safe failure code and message for **Error**, or the lack of a current result for **Unknown**
- **AND** opening and dismissing the tooltip sends no check request
- **AND** refreshing the list reads the last known outcomes without executing a program

#### Scenario: Start a check from any result

- **WHEN** the operator activates the **Ready**, **Error** or **Unknown** button with a click, tap or keyboard
- **THEN** exactly one check starts for that runtime on the selected daemon and the button shows **Checking** while it runs
- **AND** the dashboard prevents overlapping checks and shows the outcome for the same runtime without changing another runtime's result
- **AND** no separate per-row **Check** button appears

#### Scenario: Check all configured runtimes

- **WHEN** the operator chooses **Check all** and one runtime succeeds while another fails
- **THEN** each status button shows its own result and explanation
- **AND** the dashboard continues to distinguish stale or uncertain results from a completed compatibility failure

#### Scenario: Choose an icon action

- **WHEN** the operator activates the pencil or trash icon for an editable runtime by pointer or keyboard
- **THEN** the dashboard opens the selected runtime's replacement wizard or removal confirmation respectively
- **AND** the accessible action name identifies the operation and runtime
- **AND** cancellation leaves the saved definition unchanged and runs no check

#### Scenario: Check a mixed list

- **WHEN** the daemon lists both `builtin:pi` and an external `pi`
- **THEN** each has its own check button and **Check all** checks each once
- **AND** only the external entry offers edit and removal actions

#### Scenario: Scan a mixed list during a check

- **WHEN** editable and built-in rows show different results or a check is running
- **THEN** the check markers align under **Status** without a frame, including on rows with no edit or removal actions
- **AND** the command and any registry details wrap within their column
- **AND** on narrow screens commands wrap below the runtime name, status buttons regain their outline and the actions stay to the right
- **AND** keyboard traversal follows the visible order of available controls

### Requirement: Use Pi immediately on a new daemon

The daemon CLI and dashboard SHALL list the bundled runtime on capable installations without Add runtime, Registry access or manual configuration. Its display name SHALL be **Built-in** throughout the operator interface. The CLI MUST support checking Pi alone or with all runtimes and reserve replacement and removal for editable entries.

#### Scenario: Connect a clean host

- **WHEN** an operator lists runtimes before enrollment and then connects that host to a compatible Gateway
- **THEN** both lists identify the same **Built-in** runtime even with no configured external programs
- **AND** **Built-in** is available in Add agent without launching it during listing

#### Scenario: Distinguish built-in and custom Pi

- **WHEN** the account also has a custom runtime named `pi`
- **THEN** the operator sees two distinguishable entries and can still replace or remove the custom one independently

#### Scenario: Follow the built-in runtime across the dashboard

- **WHEN** an operator selects the bundled runtime, views an agent, opens a chat or inspects a saved environment
- **THEN** dashboard labels, options, accessible names, hints and warnings use **Built-in** for that runtime without exposing its harness name or internal ID
- **AND** the runtime remains findable by its displayed name in agent search
- **AND** warnings still describe provider charges and the absence of file editing tools for the bundled runtime, including for historical chats

#### Scenario: Check an external program with a similar name

- **WHEN** an operator sees **Built-in** alongside the external runtime `pi`
- **THEN** the external ID and file modification warning are preserved
- **AND** the CLI and API still accept `builtin:pi` for the bundled runtime and `pi` for the external program
- **AND** command output and API instructions that require the literal identifier retain it

## ADDED Requirements

### Requirement: Read runtime details in a terminal

The daemon CLI SHALL separate runtime context, launch details and check results into readable fields or lines. It MUST omit generated middle-dot separators and avoid substitute punctuation chains while preserving exact commands, identifiers and warnings.

#### Scenario: Review and check an installation

- **WHEN** an operator uses the runtime wizard for a detected program, registry entry or custom command
- **THEN** the execution account, home directory and mode are distinct, and the relevant source, version, target and command information remain readable at narrow widths
- **AND** disabled reasons, download or replacement warnings, confirmation and the check outcome remain identifiable without exposing environment secrets

#### Scenario: List runtimes without the wizard

- **WHEN** the operator runs a runtime command outside the interactive wizard
- **THEN** the execution context is readable as distinct fields and each reported result remains attributable to its runtime ID
