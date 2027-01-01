# Spec Delta

## ADDED Requirements

### Requirement: Check and manage runtimes from daemon details

The daemon detail page SHALL list configured runtimes for the selected host. Each runtime MUST have one check button showing a colored marker and **Ready**, **Error** or **Unknown**, with a tooltip explaining the result. The dashboard MUST offer labelled pencil and trash icon buttons for editing and removing that runtime. **Check all** and **Refresh** MUST remain separate actions.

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

- **WHEN** the operator activates the pencil or trash icon by pointer or keyboard
- **THEN** the dashboard opens the selected runtime's replacement wizard or removal confirmation respectively
- **AND** the accessible action name identifies the operation and runtime
- **AND** cancellation leaves the saved definition unchanged and runs no check
