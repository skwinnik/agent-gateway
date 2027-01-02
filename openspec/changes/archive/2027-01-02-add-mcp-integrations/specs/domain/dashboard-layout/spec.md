# Spec Delta

## ADDED Requirements

### Requirement: Reach MCP independently of Telegram

The dashboard SHALL expose **MCP** under a distinct **Integrations** heading alongside the existing **Gateways** section. MCP MUST be a direct destination in labelled navigation and the mobile drawer, with a named icon in the collapsed rail. The active state and breadcrumbs MUST identify the open destination.

#### Scenario: Reach MCP from a collapsed rail

- **WHEN** an operator activates the MCP icon by keyboard and then expands the sidebar
- **THEN** the MCP list opens with MCP highlighted under Integrations and the Telegram disclosure retains its prior state
- **AND** reloading the link returns to the same destination

#### Scenario: Open a server on a phone

- **WHEN** an operator chooses MCP in the mobile drawer and opens a server
- **THEN** the drawer closes, the current server is identifiable and the operator can return to the MCP list
- **AND** the shared header, connection status and controls remain reachable at narrow widths

### Requirement: Place Add header after the header fields

The add and edit forms for Providers and MCP servers SHALL place **Add header** after all additional header rows in visual and keyboard order.

#### Scenario: Add and remove headers

- **WHEN** an operator opens a provider or server form with no additional headers
- **THEN** **Add header** is available at the start of the empty header list
- **AND** adding a header inserts the new name and value fields immediately above the button
- **AND** removing a row keeps the button below the remaining rows, including at mobile widths

## MODIFIED Requirements

### Requirement: Read related dashboard values separately

Joining independent facts with a middle dot (`·`) or another delimiter is a design anti-pattern. The dashboard MUST avoid such chains in visible copy, page titles, hints and accessible names. It SHALL omit redundant facts and use spacing, wrapping groups, rows or labelled fields to show the rest. Supplied names, paths, commands, messages and other literal values MUST retain their contents.

#### Scenario: Identify a runtime and its settings on a narrow screen

- **WHEN** an operator inspects host details, a runtime candidate, a provider, an agent's model or a chat environment at mobile width
- **THEN** the operator can distinguish the primary value from its version, source, credential name or other relevant details without reading one long joined label
- **AND** long values remain inspectable without horizontal scrolling of the whole page
- **AND** the chat workspace still distinguishes **None** from **Host path** with its directory under `domain/agent-chats`

#### Scenario: Follow a conversation or diagnose a problem

- **WHEN** an operator reads Telegram settings, an assignment, a queued message, delivery history or a check failure
- **THEN** the view groups the relevant identity, state and detail separately and retains the available diagnostic and recovery action
- **AND** punctuation inside a supplied value or message remains intact

#### Scenario: Read a status and a count in a table

- **WHEN** a table has separate columns for status and a count
- **THEN** the status shows the result and the count appears only under its own heading
- **AND** a warning remains distinct from both values when the row wraps
- **AND** a supplied name such as `Research · Europe` remains intact
