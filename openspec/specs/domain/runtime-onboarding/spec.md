# domain/runtime-onboarding Specification

## Purpose

Let an operator configure a reusable launch definition called a Runtime on a particular daemon and check ACP compatibility from a terminal or the gateway dashboard.

## Requirements

### Requirement: Configure the same runtimes locally and remotely

The daemon CLI and dashboard SHALL offer equivalent ways to list, add, replace, check and remove runtimes for one daemon account. The CLI MUST work before enrollment and while the gateway is unreachable. The dashboard MUST target the selected daemon by ID through `system/runtime-management-api` and show when remote operations are unavailable.

#### Scenario: Recognize the saved launch

- **WHEN** an operator opens the host's Runtimes view or the local configuration wizard
- **THEN** both offer Add runtime, identify the saved entry by Runtime ID and name it a runtime through review, checking, replacement and removal
- **AND** the operator can tell that the entry describes how to start a program even when no process is running

#### Scenario: Use the retired command

- **WHEN** a script invokes `agent-gateway-daemon agents list`
- **THEN** the CLI rejects the unknown command with a nonzero exit status and performs no runtime operation

#### Scenario: Prepare a host before enrollment

- **WHEN** an operator runs `agent-gateway-daemon runtimes configure` on a host without a gateway binding and adds a runtime
- **THEN** `runtimes list` shows the saved ID and the operator can use `runtimes check <id>` without starting a service
- **AND** after enrollment the same runtime appears in that daemon's Runtimes view

#### Scenario: Manage two similarly named hosts

- **WHEN** the operator opens Runtimes for one of two online daemons with the same display name and adds a program
- **THEN** the view identifies the chosen host and only its configuration changes
- **AND** the next local list on that host shows the change without restarting the daemon

#### Scenario: Host unavailable

- **WHEN** a selected daemon is pending, offline or lacks runtime management support
- **THEN** the dashboard explains that state and disables remote actions
- **AND** it offers a fresh read when a capable daemon connects without queuing a pending change

### Requirement: Choose how to add a runtime

Both wizards SHALL offer detected programs, the official ACP Registry and a custom command. Operators MUST be able to review the intended ID and launch source, including any download and missing prerequisite, before explicitly choosing to add and check a runtime. Cancelling before confirmation MUST leave the host configuration unchanged and run no program.

#### Scenario: Choose a detected program

- **WHEN** the operator rescans a host with an installed ACP executable and a CLI that needs an adapter
- **THEN** the wizard identifies the executable and separately offers the relevant adapter for the CLI
- **AND** neither result is reported as verified by discovery alone

#### Scenario: Add from the Registry on a fresh host

- **WHEN** the operator selects a Registry entry without a corresponding local installation
- **THEN** the wizard offers the distributions and host support described in `system/runtime-discovery`
- **AND** it shows the selected version and distribution before requesting confirmation

#### Scenario: Add a custom runtime

- **WHEN** a program has no Registry entry or detection rule
- **THEN** the operator can supply an ID, executable, individual arguments and optional environment entries in either wizard

### Requirement: Keep the selected configuration after a successful check

A confirmed addition or replacement SHALL save the reviewed definition only after the check in `system/acp-connection` succeeds. Reusing an existing ID MUST require an explicit replacement. Removing an ID MUST remove only that configuration and leave installed software and other IDs intact.

#### Scenario: Change one runtime safely

- **WHEN** the operator configures two IDs for one program with different arguments and a replacement for the first fails to initialize
- **THEN** both previous definitions remain usable and the operator sees the failed check
- **AND** removing the first with `runtimes remove <id>` or the dashboard preserves the other

### Requirement: Distinguish compatibility from connectivity and provider access

Both interfaces SHALL distinguish configured entries from successful and failed checks. A successful check MUST indicate ACP v1 compatibility only. Runtime check results MUST leave daemon availability governed by `domain/daemon-onboarding`.

#### Scenario: Check a runtime without provider credentials

- **WHEN** the ACP program completes initialization and offers sign-in methods
- **THEN** the operator sees a successful ACP v1 check without any claim about account status or model access

#### Scenario: Check several configured runtimes

- **WHEN** one program fails and another succeeds during `runtimes check` or the equivalent dashboard action
- **THEN** the operator sees a separate outcome for each ID and the host remains online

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

### Requirement: Inspect instruction support

Runtime checks SHALL distinguish support for both instruction modes, Append alone and no system prompt capability. The displayed support MUST be unknown when a matching check is missing, failed or stale. Checking MUST remain independent of model access.

#### Scenario: Inspect a limited program

- **WHEN** a program successfully initializes but reports no system prompt capability
- **THEN** the check still succeeds and the operator can distinguish context delivery from unverified capability information

### Requirement: Read runtime details in a terminal

The daemon CLI SHALL separate runtime context, launch details and check results into readable fields or lines. It MUST omit generated middle-dot separators and avoid substitute punctuation chains while preserving exact commands, identifiers and warnings.

#### Scenario: Review and check an installation

- **WHEN** an operator uses the runtime wizard for a detected program, registry entry or custom command
- **THEN** the execution account, home directory and mode are distinct, and the relevant source, version, target and command information remain readable at narrow widths
- **AND** disabled reasons, download or replacement warnings, confirmation and the check outcome remain identifiable without exposing environment secrets

#### Scenario: List runtimes without the wizard

- **WHEN** the operator runs a runtime command outside the interactive wizard
- **THEN** the execution context is readable as distinct fields and each reported result remains attributable to its runtime ID
