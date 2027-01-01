# Spec Delta

## MODIFIED Requirements

### Requirement: Check and manage runtimes from daemon details

The daemon detail page SHALL list the selected host's editable runtimes and any built-in runtimes it reports. Each runtime MUST have one check button showing a colored marker and **Ready**, **Error** or **Unknown**, with a tooltip explaining the result. The dashboard MUST offer labelled pencil and trash icon buttons only for editable runtimes. **Check all** and **Refresh** MUST remain separate actions.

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

## ADDED Requirements

### Requirement: Use Pi immediately on a new daemon

The daemon CLI and dashboard SHALL list Pi as built-in on capable installations without Add runtime, Registry access or manual configuration. The CLI MUST support checking Pi alone or with all runtimes and reserve replacement and removal for editable entries.

#### Scenario: Connect a clean host

- **WHEN** an operator lists runtimes before enrollment and then connects that host to a compatible Gateway
- **THEN** both lists identify the same Pi runtime even with no configured external programs
- **AND** Pi is available in Add agent without launching it during listing

#### Scenario: Distinguish built-in and custom Pi

- **WHEN** the account also has a custom runtime named `pi`
- **THEN** the operator sees two distinguishable entries and can still replace or remove the custom one independently

### Requirement: Inspect instruction support

Runtime checks SHALL distinguish support for both instruction modes, Append alone and no system prompt capability. The displayed support MUST be unknown when a matching check is missing, failed or stale. Checking MUST remain independent of model access.

#### Scenario: Inspect a limited program

- **WHEN** a program successfully initializes but reports no system prompt capability
- **THEN** the check still succeeds and the operator can distinguish context delivery from unverified capability information
