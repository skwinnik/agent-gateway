# system/dashboard-catalog Specification

## Purpose

Let developers inspect repeatable dashboard states without running backend services and keep the catalog current as the interface evolves.

## Requirements

### Requirement: Run an isolated local catalog

After dependency installation, `pnpm storybook` from the repository root SHALL serve the catalog without a prior application build, gateway, daemon or external account. Preview data and actions MUST stay local to the preview. The catalog MUST never contact a real management API or expose private worktree state.

#### Scenario: Start from a fresh checkout

- **WHEN** a developer starts the catalog with no gateway or daemon running and no local data
- **THEN** page and UI Kit stories render from the checkout using synthetic examples
- **AND** opening a chat or a Telegram settings view requires no credentials

#### Scenario: Preview a destructive action alongside a running gateway

- **WHEN** a developer has a gateway running or a management URL configured and confirms deletion in a preview
- **THEN** no request reaches the gateway and no real record changes
- **AND** an operation without a simulated response fails locally

### Requirement: Open a specific page state directly

The Pages section SHALL offer individually linkable states for Daemons, Runtimes, Agents, Chats, Telegram and MCP. Each story MUST show the dashboard's own layout, navigation, header, styles and feature controls. Opening a story directly or returning to it MUST reproduce its initial state under the selected global settings without relying on earlier interactions.

#### Scenario: Inspect a pending permission

- **WHEN** a developer follows a link to the chat permission story with the simulated backend connected
- **THEN** the selected chat, its history and the pending permission prompt are visible without starting a conversation

#### Scenario: Return to an open dialog

- **WHEN** a developer closes the daemon deletion dialog, selects another story and reopens the confirmation story
- **THEN** the original dialog is open for the same synthetic daemon and no edits from the previous visit remain

#### Scenario: Inspect integration controls without a live server

- **WHEN** a reviewer opens the MCP form, an agent's Gateways or Integrations story or a pending MCP review in Chats
- **THEN** isolated data reproduces the disabled OAuth choice, existing Telegram workflows, per-tool Disabled, Ask and Allow choices and the two one-time review actions in their respective views
- **AND** refreshing the tool list or answering a review contacts no real server and reopening the story restores its initial state

#### Scenario: Compare a server's check, catalog and connections

- **WHEN** a reviewer opens the populated MCP list, **Configure** or **Agents** directly
- **THEN** the list shows passed, failed and unchecked servers and a warning tooltip beside a stale count
- **AND** both tabs show the status, **Check** and the delete icon in the header, with the URL and **Edit** in **Basics** only on **Configure**
- **AND** the reviewer can inspect a failed connection check separately from a failed refresh with retained tools
- **AND** the server's **Agents** tab has separate populated and empty examples with no previous navigation required

#### Scenario: Compare the two header editors

- **WHEN** a reviewer opens the add and edit stories for Providers and MCP
- **THEN** the stories support adding and removing multiple header rows and checking the position of **Add header** with a keyboard
- **AND** saved headers start masked and reopening each story discards any draft values

### Requirement: Inspect shared controls independently

The UI Kit section SHALL present each public control family with the dashboard theme and representative variants. Interactive examples MUST support the same keyboard, focus and disabled behavior as the controls in the application.

#### Scenario: Inspect selection inside a dialog

- **WHEN** a developer opens the selection example inside a dialog and presses Escape with the list open
- **THEN** the list closes, the dialog remains open and focus returns to the trigger

### Requirement: Vary connection and viewport independently

Page stories SHALL support Connected, Connecting and Disconnected backend settings and desktop, tablet and mobile viewports. Switching the backend MUST drive the dashboard and active chat subscriptions without restarting the story. Connection loss MUST remain distinct from a daemon going offline. Global selections MUST carry across stories until changed.

#### Scenario: Lose updates after loading data

- **WHEN** a developer filters the populated Daemons page to online hosts and switches from Connected to Disconnected
- **THEN** the header reports reconnection, the page warns about stale records and the filter and last known host states remain visible
- **AND** switching back to Connected delivers a current snapshot and clears the warning without resetting the filter

#### Scenario: Inspect the first connection

- **WHEN** a developer opens Daemons in Connecting before any records have arrived
- **THEN** the header indicates a pending connection and the page shows its loading state
- **AND** switching to Disconnected before the first snapshot shows the initial load failure without stale records

#### Scenario: Interrupt an active chat

- **WHEN** a developer switches a loaded chat to Disconnected
- **THEN** the header and conversation reflect the interruption while the existing history remains visible
- **AND** restoring the connection resumes updates for the same conversation

#### Scenario: Compare screen sizes

- **WHEN** a developer changes the viewport to mobile while disconnected and selects another page story
- **THEN** the new preview uses the mobile dashboard layout and retains the disconnected setting

### Requirement: Plan Storybook maintenance for UI changes

Every new or revised OpenSpec task list for a change that adds, alters or removes dashboard UI or shared UI Kit presentation or behavior SHALL include a dedicated Storybook checkbox. It MUST identify the affected pages or controls, the states to add, update or retire and how to verify them. Public documentation tasks MUST remain separate. Changes with no UI effect SHALL omit this checkbox.

#### Scenario: Change a dashboard state

- **WHEN** a change introduces a chat failure state visible to operators
- **THEN** its tasks include a checkbox to add or update the Chats failure story and verify the message and available actions
- **AND** the task to update operator documentation remains independent

#### Scenario: Change a shared control

- **WHEN** a change alters how a shared selector displays disabled options without adding a dashboard page
- **THEN** its tasks include a checkbox to update and verify the affected UI Kit stories

#### Scenario: Remove an obsolete state

- **WHEN** an existing plan expands to remove a dashboard dialog
- **THEN** its revised tasks include a checkbox to retire or update the dialog stories and verify the remaining examples

#### Scenario: Plan work without a UI change

- **WHEN** a change only revises daemon logging without affecting the dashboard or UI Kit
- **THEN** its tasks omit Storybook maintenance

### Requirement: Reproducible dashboard navigation previews

The catalog SHALL expose repeatable previews of the shipping dashboard in labelled, collapsed and mobile navigation states. Reviewers SHALL be able to open the Telegram dropdown, follow its directory link and check the breadcrumb return path with isolated data. These states SHALL be available through the regular page stories without a separate prototype implementation.

#### Scenario: Review the collapsed hierarchy

- **WHEN** a reviewer directly opens the collapsed desktop example under Pages
- **THEN** the dashboard starts on the icon rail and the Telegram trigger opens the two destinations described by `domain/dashboard-layout`
- **AND** choosing Users & Groups and returning through the Telegram breadcrumb works inside the preview
- **AND** reopening the original story restores its initial state.

#### Scenario: Review responsive navigation during a connection change

- **WHEN** a reviewer switches a dashboard page to the phone viewport and changes the connection state
- **THEN** the labelled drawer, current breadcrumb and gateway status can be inspected together without a running gateway
- **AND** changing the connection alone preserves the selected page.

#### Scenario: Find the approved design after adoption

- **WHEN** a reviewer opens the catalog after the redesign
- **THEN** Pages shows the compact production views and UI Kit shows their shared controls
- **AND** the catalog contains no standalone Design / Daemons variants or duplicate navigation implementation.

### Requirement: Browse stories by the visible dashboard screen

**Pages** SHALL follow dashboard navigation order. Each distinct scenario MUST have one home under the area and screen, tab or dialog visible when it opens. Shared navigation examples SHALL appear directly under **Pages / Navigation** and shared controls under **UI Kit**. Within a screen, the usual state MUST precede variations, then loading states and finally failures.

#### Scenario: Browse dashboard areas

- **WHEN** a reviewer browses **Pages**
- **THEN** the dashboard areas appear in order as Daemons, Providers, Agents, Chats, Telegram and MCP, followed by Navigation
- **AND** Runtimes appears under Daemons, Keys under Providers and Users & Groups under Telegram
- **AND** the shared sidebar and mobile drawer examples are accessible under Navigation

#### Scenario: Find a state involving more than one feature

- **WHEN** a reviewer looks for Telegram connection settings or a group move review for an agent
- **THEN** each example appears once under **Agents / Gateways**
- **AND** MCP tool access appears under **Agents / Integrations**, server configuration under **MCP / Configure** and a pending tool review in a chat under **Chats**

#### Scenario: Compare a list with its loading and failure states

- **WHEN** a reviewer expands **Daemons / List**
- **THEN** the populated list appears first, followed by variations such as the empty list, then loading and failures
- **AND** an initial failure remains distinguishable from a connection interruption after records have loaded

### Requirement: Find and reopen a named page state

Reviewers SHALL be able to find a page state by browsing the sidebar or searching for the screen name. Each screen MUST use a recognizable dashboard label and each story MUST name its state in sentence case, preserving acronyms and proper names. Every distinct state MUST have a direct URL that reproduces the advertised view on reload under the selected global settings.

#### Scenario: Find a failed model lookup

- **WHEN** a reviewer searches for **Add agent** or browses **Pages / Agents / Add agent**
- **THEN** **Model list failed** is available alongside **Built-in**, **External** and **Manual model ID**
- **AND** opening its link with the backend connected shows the Add agent dialog with a failed model lookup and a way to retry
- **AND** after a successful retry, reloading the story reproduces the failure

#### Scenario: Find a conversation awaiting permission

- **WHEN** a reviewer searches for **Conversation** or browses **Pages / Chats / Conversation**
- **THEN** **Permission requested** is available alongside **History**, **Streaming reply** and **Failed turn**
- **AND** opening or reloading its link with the backend connected shows the selected chat, its history and the outstanding permission prompt

#### Scenario: Find a pending bot registration

- **WHEN** a reviewer searches for **Bot registration** or browses **Pages / Telegram / Bot registration**
- **THEN** opening or reloading **Pending** with the backend connected shows the request waiting for Telegram in the bot list
- **AND** the ready-for-review row, the open registration review and the expired request remain separately selectable and linkable
