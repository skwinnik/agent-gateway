# Spec Delta

## Purpose

Give operators a Web interface for testing agents and reviewing durable conversations in their original environments.

## ADDED Requirements

### Requirement: Browse conversations alongside the selected thread

On wide screens, Chats SHALL show the list to the right of the open conversation, separate from global navigation. Each row MUST show title, agent, source, last activity, a last-message preview when present and any read-only state. Operators MUST be able to search by title, filter by agent and reopen a chat by its own URL. A single status filter MUST offer Current (the default, writable unarchived chats), Read-only (other unarchived chats) and Archived (all archived chats regardless of access).

#### Scenario: Switch the status filter

- **WHEN** an operator switches from Read-only to Archived
- **THEN** the agent and title filters stay in place
- **AND** matching archived chats appear whether or not the operator can send messages

#### Scenario: Inspect recent chats

- **WHEN** an operator selects one agent and searches for a title in the current view
- **THEN** only matching conversations appear, most recently active first
- **AND** opening one keeps the list visible on desktop and shows only that conversation's messages

#### Scenario: Read on a small screen

- **WHEN** the operator opens a chat from a filtered list on mobile
- **THEN** the thread occupies its own view with a way back to the same filtered list
- **AND** reloading the chat URL restores the selected conversation

### Requirement: Start independent Web chats

The New chat dialog SHALL ask only for an available agent and show its environment for identification. The gateway MUST assign Web as the source, without a channel selector, and give every chat its own history. There MUST be no external channel setup or synthetic external conversations.

#### Scenario: Start twice with the same agent

- **WHEN** an operator creates two chats with the same agent
- **THEN** both appear with source Web and distinct IDs
- **AND** messages sent to the first never appear in the second, including after a gateway restart

#### Scenario: No eligible agents exist

- **WHEN** the operator tries to start a chat without an available agent
- **THEN** the dashboard explains how to create or repair an agent and creates no conversation

### Requirement: Inspect the original environment

Each chat SHALL retain an immutable snapshot of the daemon ID and name, runtime ID, workspace and agent environment revision at creation. A right-side details panel MUST show the snapshot, agent, source, access state, creation time, message count and copyable conversation ID.

#### Scenario: Audit after an agent moves

- **WHEN** the operator opens a chat created on a previous daemon after the agent has moved and been renamed
- **THEN** details show the current agent name with the original daemon, runtime, workspace and revision
- **AND** inspecting this record still works after the original daemon has been deleted

### Requirement: Test a conversation with simulated replies

The thread SHALL identify the agent and source, clearly label Demo mode and show a simulated reply progressively for each accepted user message. The operator MUST be able to submit text with Enter and insert a line break with Shift+Enter. Testing MUST work without an ACP session, provider connection or program launch.

#### Scenario: Follow a simulated reply

- **WHEN** the operator submits a multiline message in a writable Web chat
- **THEN** the thread shows the user's message and a visibly simulated assistant response with timestamps
- **AND** returning to the thread shows the completed exchange once, with its formatting intact

### Requirement: Restrict message submission in the dashboard

The dashboard SHALL allow sending only in active Web chats. For a permanently read-only chat under `domain/gateway-agents`, the thread MUST replace the composer with the reason and offer a new chat when the agent is available. A different source MUST allow audit only, independently of whether that conversation is active in its own channel.

#### Scenario: Review an older environment

- **WHEN** an operator opens a chat made read-only by an environment change
- **THEN** the original messages remain visible with the explanation and no send control
- **AND** starting a new chat with the rebound agent leaves the old conversation untouched

#### Scenario: Inspect a conversation from another source

- **WHEN** the dashboard displays a conversation whose source is not Web
- **THEN** history is visible without a composer even if the conversation is active

### Requirement: Organize history independently of write access

Operators SHALL be able to rename, archive and manually unarchive any Web chat from its row or open thread. The first user message MUST supply a default title unless a manual title already exists. The default Chats view MUST exclude archived chats. Archiving MUST leave permissions and messages unchanged. Chat deletion MUST NOT be offered.

#### Scenario: Preserve an operator's title

- **WHEN** an operator renames an empty chat and sends its first message
- **THEN** the chosen title remains in the list and thread across reloads

#### Scenario: Archive a writable chat

- **WHEN** the operator archives an active chat and sends another message from Archived
- **THEN** it stays writable and appears only in Archived until manually restored

#### Scenario: Restore a locked chat

- **WHEN** the operator renames and unarchives a read-only chat
- **THEN** it returns to Read-only under the chosen title with its original messages, snapshot and read-only reason
