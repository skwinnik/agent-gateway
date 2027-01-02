# domain/dashboard-layout Specification

## Purpose

Give operators a compact, consistent workspace for managing daemons, runtimes, agents, conversations and Telegram at desktop and mobile widths.

## Requirements

### Requirement: Desktop sidebar and Telegram hierarchy

The dashboard SHALL offer labelled and icon-only desktop navigation, with a persistent toggle in the header, an identifiable active section and accessible names for every icon. Daemons, Agents and Chats SHALL be direct destinations. Users & Groups SHALL be a child of Telegram in both modes.

#### Scenario: Expand a section independently of navigating

- **WHEN** an operator toggles the Telegram disclosure under Gateways in the labelled sidebar
- **THEN** the indented Users & Groups link appears or disappears without changing the open page
- **AND** activating the Telegram label opens the bot list.

#### Scenario: Reach both destinations from a single icon

- **WHEN** an operator activates the Telegram icon on the collapsed rail
- **THEN** a keyboard-operable dropdown beside the rail presents Telegram followed by the indented Users & Groups link
- **AND** the rail has no separate Users & Groups icon
- **AND** dismissing the menu with Escape returns focus to Telegram without navigating.

#### Scenario: Visit the directory with the sidebar collapsed

- **WHEN** an operator chooses Users & Groups from the dropdown
- **THEN** the menu closes, the directory opens and the rail stays collapsed with Telegram highlighted
- **AND** expanding the sidebar reveals the current Users & Groups link under Telegram.

### Requirement: Compact page header and return paths

Every dashboard view SHALL share a compact header with the sidebar toggle, a separator, breadcrumb navigation and gateway connection status. The current breadcrumb SHALL identify the page as its single main heading. Ancestors SHALL be actionable and list totals, when shown, SHALL sit next to the heading. The connection status SHALL be distinguishable from individual resource states.

#### Scenario: Filter a list during a reconnect

- **WHEN** a Daemons list with three entries is filtered to one while the gateway reconnects
- **THEN** the header shows Agent Gateway followed by Daemons with a total of three
- **AND** the gateway status reads Reconnecting while the row retains its own last known daemon state.

#### Scenario: Return from a detail view

- **WHEN** an operator opens a daemon's runtimes, agent details, a conversation, bot details or Users & Groups
- **THEN** the trail includes the parent Daemons, Agents, Chats or Telegram destination and a descriptive current heading
- **AND** activating the parent returns to the corresponding list with applicable route filters preserved
- **AND** activating Agent Gateway opens the Daemons list even if a daemon was previously selected.

### Requirement: Compact work areas across all dashboard pages

The dashboard SHALL use the same compact hierarchy across lists, details, tabs, conversations, forms and overlays, including loading, empty, unavailable and error states. Collection views SHALL group applicable filters, search and primary actions immediately above the results. Tabular views SHALL use the available width with fine row separators, compact headings, readable state labels and aligned actions.

#### Scenario: Scan and manage daemons

- **WHEN** an operator views populated Daemons on desktop
- **THEN** the underlined All, Online, Pending and Offline filters share a toolbar with name or ID search and Add daemon
- **AND** each row presents the name, labelled status with a dot, platform and version when known, and existing actions with their availability intact
- **AND** searching by ID still identifies the matching daemon when names coincide.

#### Scenario: Manage resources beyond Daemons

- **WHEN** an operator visits Runtimes, Agents, Telegram bots or Users & Groups and opens an available detail or edit surface
- **THEN** the view uses the shared heading, spacing, controls and status treatment
- **AND** identity, readiness, diagnostic information, validation and confirmation steps remain available for the selected resource.

#### Scenario: Work in Chats

- **WHEN** an operator opens a conversation from the compact Chats workspace
- **THEN** the list, transcript, permission requests, queue and available composer share the dashboard typography and action hierarchy
- **AND** long messages and commands remain inspectable and applicable actions remain reachable within the viewport.

### Requirement: Responsive navigation and continuity

At mobile widths the dashboard SHALL replace persistent side navigation with a dismissible labelled drawer. At constrained widths it SHALL reflow controls and metadata while keeping the current page, connection state and available actions accessible. Changing navigation presentation alone SHALL preserve the current route, filters, selection, drafts and pending work.

#### Scenario: Navigate on a phone

- **WHEN** an operator opens the sidebar on a phone
- **THEN** the drawer exposes the labelled destinations and Telegram disclosure
- **AND** choosing a destination closes it while dismissing it without a selection restores focus to the toggle.

#### Scenario: Resize during a task

- **WHEN** an operator collapses the sidebar or changes viewport width while searching a list, editing a form or composing a message
- **THEN** the active work and entered values survive the change
- **AND** the current heading and accessible connection label remain available
- **AND** controls and row actions can be reached without horizontal scrolling of the entire page.

### Requirement: Standalone API reference

The dashboard SHALL keep an API reference shortcut at the foot of the sidebar in all navigation modes. The interactive reference SHALL retain its standalone destination and share the dashboard's typography, colors and spacing on gateway-owned surfaces.

#### Scenario: Open the reference from the rail

- **WHEN** an operator activates API reference in collapsed navigation
- **THEN** the interactive reference opens at `/docs` in a separate tab with its operation controls available
- **AND** the dashboard stays on the current view.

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
