# Spec Delta

## MODIFIED Requirements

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
