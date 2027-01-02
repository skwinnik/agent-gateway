# Spec Delta

## ADDED Requirements

### Requirement: Scan status badges across dashboard views

The dashboard SHALL use the compact status treatment in `system/ui-kit`. Statuses under visible column headings MUST align with the heading without a frame or inset. Standalone statuses MUST retain their outline. Each badge MUST retain its meaning and interaction, including any explanation or action. Gateway connectivity MUST remain distinguishable from the state of a resource.

#### Scenario: Compare statuses across views

- **WHEN** an operator checks the gateway header, daemon availability, runtime checks, agent readiness or Telegram status, review and readiness badges
- **THEN** each standalone status uses one outline around its marker and label, including when a check button provides the outline
- **AND** narrowing the header keeps the gateway status accessible even when only its marker is visible
- **AND** counts, filter choices and unrelated icons do not acquire status semantics

#### Scenario: Align statuses in a table

- **WHEN** Agents, Daemons, Runtimes or Telegram bots display column headers
- **THEN** each status marker starts at the same left edge as its column heading, including management and registration states
- **AND** when Agents, Runtimes or Telegram bots hide the header and show cards, each status regains its outline
- **AND** Daemons keeps unframed statuses while the headings remain visible at narrow widths

#### Scenario: Inspect a badge in a navigable row

- **WHEN** an operator uses a badge in Agents or the list of agents connected to a Telegram bot
- **THEN** inspecting **Not ready** or **Error** reveals the existing guidance without navigating
- **AND** **Ready** remains passive row content with no extra focus stop

### Requirement: Read related dashboard values separately

The dashboard SHALL present distinct facts using spacing, wrapping groups, rows or labelled fields. It MUST omit the middle dot as a generated separator in visible copy, page titles, hints and accessible names. It MUST avoid rebuilding the same chains with another delimiter. Supplied names, paths, commands, messages and other literal values MUST retain their contents.

#### Scenario: Identify a runtime and its settings on a narrow screen

- **WHEN** an operator inspects host details, a runtime candidate, a provider, an agent's model or a chat environment at mobile width
- **THEN** the operator can distinguish the primary value from its version, source, credential name or other relevant details without reading one long joined label
- **AND** long values remain inspectable without horizontal scrolling of the whole page
- **AND** the chat workspace still distinguishes **None** from **Host path** with its directory under `domain/agent-chats`

#### Scenario: Follow a conversation or diagnose a problem

- **WHEN** an operator reads Telegram settings, an assignment, a queued message, delivery history or a check failure
- **THEN** the view groups the relevant identity, state and detail separately and retains the available diagnostic and recovery action
- **AND** punctuation inside a supplied value or message remains intact
