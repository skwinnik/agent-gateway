# domain/agent-chats Specification

## Purpose

Give operators a Web interface for testing agents and reviewing durable conversations in their original environments.

## Requirements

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

The New chat dialog SHALL ask only for an available agent and show its environment for identification. The gateway MUST assign Web as the source, without a channel selector, and give every chat its own history. New chat MUST offer no external channel setup or synthetic external conversations. Configure Telegram separately under `domain/telegram-gateway`.

#### Scenario: Start twice with the same agent

- **WHEN** an operator creates two chats with the same agent
- **THEN** both appear with source Web and distinct IDs
- **AND** messages sent to the first never appear in the second, including after a gateway restart

#### Scenario: No eligible agents exist

- **WHEN** the operator tries to start a chat without an available agent
- **THEN** the dashboard explains how to create or repair an agent and creates no conversation

#### Scenario: Enable a bot

- **WHEN** an operator enables a bot and opens New chat
- **THEN** the dialog still creates only Web chats, and enabling the bot alone creates no history or agent session

### Requirement: Inspect the original environment

Each chat SHALL retain an immutable snapshot of the daemon ID and name, runtime ID, workspace and agent environment revision at creation. A right-side details panel MUST show the snapshot, agent, source, access state, creation time, message count and copyable conversation ID.

#### Scenario: Audit after an agent moves

- **WHEN** the operator opens a chat created on a previous daemon after the agent has moved and been renamed
- **THEN** details show the current agent name with the original daemon, runtime, workspace and revision
- **AND** inspecting this record still works after the original daemon has been deleted

### Requirement: Restrict message submission in the dashboard

The dashboard SHALL allow sending only in active Web chats. For a permanently read-only Web chat under `domain/gateway-agents`, the thread MUST replace the composer with the reason and offer a new chat when the agent is available. Other sources MUST allow audit only, except for the Telegram controls below. Telegram MUST never have a Web composer.

#### Scenario: Review an older environment

- **WHEN** an operator opens a chat made read-only by an environment change
- **THEN** the original messages remain visible with the explanation and no send control
- **AND** starting a new chat with the rebound agent leaves the old conversation untouched

#### Scenario: Inspect a conversation from another source

- **WHEN** the dashboard displays a conversation whose source is not Web
- **THEN** history is visible without a composer even if the conversation is active

#### Scenario: Inspect a Telegram topic

- **WHEN** an operator opens a Telegram conversation from the Read-only list or its direct link
- **THEN** the thread identifies the bot, chat, topic, active or retired route, agent, request authors and the outcomes of queued and steering inputs
- **AND** it distinguishes disabled Web input from a permanent lock or inactive Telegram route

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

### Requirement: Send live messages from Web chats

The thread SHALL identify the agent and source, make the execution host, runtime and workspace visible before sending and explain that the agent can use provider resources and modify files. Enter MUST submit one message through `system/turn-api`, queuing it when a turn is active or messages are waiting. Shift+Enter MUST insert a line break. Creating, browsing or reopening a chat MUST NOT start a program or send history.

#### Scenario: Write while the agent is working

- **WHEN** the operator types during a turn and presses Enter
- **THEN** the message appears in that chat's ordered queue and the input clears for the next draft
- **AND** the operator can remove a waiting message, stop the current turn or keep editing a new draft without interrupting the reply

#### Scenario: First real send in an older chat

- **WHEN** an operator reopens a writable conversation containing simulated replies
- **THEN** the old replies retain their Demo labels and the composer makes clear the next send will use the actual runtime
- **AND** only the newly submitted message goes to the agent

#### Scenario: Host cannot run a turn

- **WHEN** the daemon is offline, lacks execution support or the runtime needs provider authentication
- **THEN** the operator sees the specific problem and how to reconnect, upgrade or configure the host
- **AND** history remains readable without a permanent lock, simulated fallback or automatic send when the host returns

### Requirement: Follow an independent turn through completion

The dashboard SHALL show the user message, real incremental assistant output, tool activity, timestamps and final outcome in the originating thread. It MUST prevent a concurrent send in that conversation while allowing other chats to proceed. Switching views, losing a browser connection or closing the page MUST NOT cancel the work.

#### Scenario: Follow a multiline reply

- **WHEN** the agent streams text, runs a tool and continues replying
- **THEN** the operator sees partial text before completion and the tool's changing status in context
- **AND** returning to the thread shows the saved messages once with safe Markdown and code formatting intact

#### Scenario: Switch conversations mid-turn

- **WHEN** the operator switches to a second chat for the same agent and later returns on another device
- **THEN** the second chat has independent history and context, and the original chat shows current progress or the actual result
- **AND** archive and permanent access rules still apply to both chats

#### Scenario: Lost execution result

- **WHEN** the gateway cannot determine whether the agent completed a request
- **THEN** the operator sees that the outcome is unknown, the partial output and a warning that side effects may have occurred
- **AND** no automatic retry or success indication appears

### Requirement: Review tool permissions and stop work

For each pending permission the thread SHALL show the operation, available command and path details in full and the agent's choices with their scopes. Only explicit selection may grant access. Stop MUST be available during generation and decision waits. The thread MUST distinguish stopping, confirmed cancellation, refusal, limits, failure and normal completion.

#### Scenario: Review an agent request

- **WHEN** the agent offers a one-time refusal and a persistent allowance
- **THEN** the operator can tell their effects apart and select one without a preselected approval
- **AND** agent-supplied text cannot execute scripts, fetch remote content automatically or obscure the scope of the decision

#### Scenario: Stop while a tool is waiting

- **WHEN** a second tab requests cancellation
- **THEN** the initial tab stops accepting decisions as soon as the state changes and both views retain all saved partial text
- **AND** cancellation is not presented as undoing earlier tool effects

### Requirement: Keep the chat when agent context is lost

The conversation SHALL retain its ID, original environment and complete visible history across agent sessions. After successful native recovery the operator MUST be able to continue without a duplicate transcript. If recovery is unavailable, the dashboard MUST offer a choice to continue with fresh context or cancel, explaining that the agent will receive only the pending message.

#### Scenario: Choose a fresh start

- **WHEN** the operator confirms after the agent has lost its session
- **THEN** the same chat shows a persistent context boundary before the pending message and sends that message once
- **AND** earlier messages remain available for review without being copied or summarized for the new session

#### Scenario: Decline a fresh start

- **WHEN** the operator cancels the proposed continuation
- **THEN** the chat indicates that the pending message was never sent to the agent and retains its earlier transcript
- **AND** a later message cannot silently start fresh in place of the lost session

#### Scenario: Temporary interruption

- **WHEN** the daemon connection drops briefly or an agent reports a temporary error
- **THEN** the operator sees reconnection or a recoverable failure without being asked to discard the current context

### Requirement: Review Telegram work from Chats

Operators SHALL be able to review live Telegram work, answer tool permissions, confirm or decline fresh context, stop active work, remove waiting messages and resume an eligible paused queue in Chats. These controls MUST follow `system/turn-api` and identify the affected conversation and request. Telegram access, steering and approval settings MUST NOT remove these dashboard controls.

#### Scenario: Decide while Telegram review is restricted

- **WHEN** **Who can approve in Telegram** is **Nobody** or the selected reviewer list is empty, and the agent requests permission
- **THEN** the operator sees the full safe details and options with their scopes and can select one without any preselected approval
- **AND** a resolution made elsewhere or expiry removes the action on refresh or live update

#### Scenario: Review an interrupted conversation

- **WHEN** a Telegram turn needs fresh context or its queue is paused
- **THEN** the operator can review what will be sent and explicitly continue or decline the pending work
- **AND** a retired or permanently locked route retains its original history and offers no controls that could start work
