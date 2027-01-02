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

Each chat SHALL retain an immutable snapshot of the daemon ID and name, runtime ID, workspace choice and agent environment revision at creation. The dashboard MUST display **None** alone or **Host path** with its absolute path. A right-side details panel MUST show the snapshot, agent, source, access state, creation time, message count and copyable conversation ID.

#### Scenario: Audit after an agent moves

- **WHEN** the operator opens a chat created on a previous daemon after the agent has moved and been renamed
- **THEN** details show the current agent name with the original daemon, runtime, workspace and revision
- **AND** inspecting this record still works after the original daemon has been deleted

#### Scenario: Inspect a workspace before and after sending

- **WHEN** an operator selects an agent in New chat and then inspects the thread and its details
- **THEN** each view shows **None** without a path or explanation, or **Host path** with the configured directory
- **AND** opening a chat or inspecting its details allocates no directory

#### Scenario: Start another session in the same chat

- **WHEN** a Web or Telegram chat continues with confirmed fresh context
- **THEN** the original workspace choice and revision remain visible and **None** still appears on its own when selected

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

The thread SHALL identify the agent and source, make the execution host, runtime and workspace visible before sending and explain possible provider charges and the runtime's ability to modify files. Enter MUST submit one message through `system/turn-api`, queuing it when a turn is active or messages are waiting. Shift+Enter MUST insert a line break. Creating, browsing or reopening a chat MUST NOT start a program or send history.

#### Scenario: Write while the agent is working

- **WHEN** the operator types during a turn and presses Enter
- **THEN** the message appears in that chat's ordered queue and the input clears for the next draft
- **AND** the operator can remove a waiting message, stop the current turn or keep editing a new draft without interrupting the reply

#### Scenario: First real send in an older chat

- **WHEN** an operator reopens a writable conversation containing simulated replies
- **THEN** the old replies retain their Demo labels and the composer makes clear the next send will use the actual runtime
- **AND** the agent receives the new input with any applicable chat instructions and no simulated history

#### Scenario: Host cannot run a turn

- **WHEN** the daemon is offline, lacks execution support or the runtime needs provider authentication
- **THEN** the operator sees the specific problem and the applicable connection, upgrade or provider guidance
- **AND** history remains readable without a permanent lock, simulated fallback or automatic send when the host returns

#### Scenario: Review the runtime before sending

- **WHEN** an operator checks the send warning or chat details for a Web conversation
- **THEN** both built-in Pi and external runtimes warn about possible provider charges
- **AND** Built-in has no native host file tools and external programs retain the warning that they can change files on the host
- **AND** when MCP tools are enabled the operator can tell that the agent may act through connected services, including actions that change data

#### Scenario: Resolve a provider authentication failure

- **WHEN** a turn reports `auth_required`
- **THEN** Chats directs the operator to **Providers** in Gateway for `builtin:pi` and to provider setup in the daemon account for external runtimes, including a custom `pi`
- **AND** the guidance follows the chat's original runtime even if the agent has since moved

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

For each pending permission the thread SHALL show the operation, available command and path details in full and the offered choices with their scopes. Only explicit selection may grant access. Stop MUST be available during generation and decision waits. The thread MUST distinguish stopping, confirmed cancellation, refusal, limits, failure and normal completion.

#### Scenario: Review an agent request

- **WHEN** the agent offers a one-time refusal and a persistent allowance
- **THEN** the operator can tell their effects apart and select one without a preselected approval
- **AND** agent-supplied text cannot execute scripts, fetch remote content automatically or obscure the scope of the decision

#### Scenario: Stop while a tool is waiting

- **WHEN** a second tab requests cancellation
- **THEN** the initial tab stops accepting decisions as soon as the state changes and both views retain all saved partial text
- **AND** cancellation is not presented as undoing earlier tool effects

#### Scenario: Approve just one MCP action

- **WHEN** an Ask invocation under `domain/mcp-integrations` is pending in a Web or Telegram thread
- **THEN** the operator sees the server, exact tool, safe argument details and one-time approval and refusal with no default selection
- **AND** a runtime permission remains a separate decision and neither choice changes the agent's saved policy
- **AND** resolution, revocation or expiry removes the actions while safe tool progress remains visible without raw results

### Requirement: Keep the chat when agent context is lost

The conversation SHALL retain its ID, original environment and complete visible history across agent sessions. After successful native recovery the operator MUST be able to continue without a duplicate transcript. If recovery is unavailable, the dashboard MUST offer a choice to continue with fresh context or cancel, explaining that the fresh session uses the pending message with any original chat instructions and no earlier history.

#### Scenario: Review a fresh start

- **WHEN** the operator reviews the choice in Chats for a Web or Telegram conversation
- **THEN** the explanation is the same with or without instructions and reveals neither their contents nor their mode
- **AND** it makes no reference to later edits on the agent

#### Scenario: Choose a fresh start

- **WHEN** the operator confirms after the agent has lost its session
- **THEN** the same chat shows a persistent context boundary before the pending message and sends that message once with instruction delivery as defined in `system/acp-sessions`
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

### Requirement: Keep the original instructions for the life of a chat

Each Web and Telegram conversation SHALL retain the instruction text and selected mode, including absence, from its creation. Changes or clearing on the agent MUST affect only newly created conversations. Existing conversations from before this feature MUST retain no Gateway instructions. Instructions MUST stay out of user messages, titles, previews, visible history and chat details.

#### Scenario: Edit before sending the first message

- **WHEN** a Web chat is created with Append and the agent switches to Replace with new text before its first message
- **THEN** the original chat uses the old text and Append while a new chat uses the new text and Replace
- **AND** the first chat remains writable without an environment change or a new notice

#### Scenario: Restore or replace a session in the same chat

- **WHEN** the operator clears the agent's instructions and then resumes, loads or confirms a fresh context for an earlier conversation
- **THEN** delivery follows `system/acp-sessions` using that chat's original instructions
- **AND** the next newly created conversation receives no instructions

#### Scenario: Start a new Telegram conversation

- **WHEN** the operator edits instructions during a Telegram conversation with queued work
- **THEN** existing and queued turns keep the original instructions
- **AND** after an accepted `/new` the next admitted message starts a conversation with the updated instructions

### Requirement: Open a live inspector in Chats

Chats SHALL offer an explicitly opened **Debug** panel for the selected Web or Telegram thread using `system/runtime-debug-api`. It MUST start closed, identify the observed chat, warn that content can be sensitive and let the operator use the chat while watching. The panel MUST remain separate from chat details, history, fresh-context review and Telegram.

#### Scenario: Watch the first Web message

- **WHEN** an operator opens Debug on a new Web conversation
- **THEN** the panel distinguishes connecting from live and waits for activity without sending a message
- **AND** the operator can send the first message and inspect its execution without losing the subscription

#### Scenario: Monitor a Telegram turn on a narrow screen

- **WHEN** the operator opens Debug on an active Telegram conversation and switches between the trace and the thread
- **THEN** incoming events continue to arrive and long payloads remain readable
- **AND** Web input stays disabled, existing stop and decision controls remain reachable and Telegram participants receive no diagnostics

#### Scenario: A host cannot provide live data

- **WHEN** Debug reports a closed binding, offline daemon or incompatible version
- **THEN** the panel identifies the cause and any applicable recovery action without implying that chat execution has failed

### Requirement: Inspect individual exchanges

The panel SHALL group live events by turn, show direction, operation, timing, outcome and correlation between requests and responses, and let the operator expand sanitized JSON. Pi assistant and compaction calls MUST be labeled separately. For an external program, the panel MUST identify the provider exchange as unavailable while showing observed ACP traffic.

#### Scenario: Follow an interrupted stream

- **WHEN** a provider streams a partial answer before cancellation or failure
- **THEN** the operator can distinguish the outgoing request, received chunks, runtime updates and final outcome
- **AND** the view shows available elapsed time, HTTP status, token usage when supplied and the relevant finish or stop reasons

#### Scenario: Inspect a tool call

- **WHEN** an external program issues a tool call, requests permission and updates its status
- **THEN** the operator can match the visible call, decision and result by their identifiers and inspect safe fields as inert text
- **AND** expanding a row grants no permission, executes no content and loads no remote resource

### Requirement: Compare the path of instructions

The Debug **Instructions** view SHALL compare the sampled agent configuration, original chat instructions, observed delivery to the runtime and observed system content of each built-in assistant request. It MUST show mode and text differences including whitespace, distinguish absent instructions from missing evidence and exclude compaction from the assistant comparison.

#### Scenario: Find a stale chat prompt

- **WHEN** the agent now uses Replace with new text and the observed chat was created with different Append instructions
- **THEN** the operator sees the changed text and mode, the original text sent to the runtime and the default prefix and separator in the outgoing Pi system message
- **AND** the comparison keeps both versions intact and explains that a new chat uses the current instructions

#### Scenario: Verify Replace

- **WHEN** a new Pi chat uses Replace with multiline text
- **THEN** the view shows the ACP override and the actual outgoing system message, highlighting any difference from the original chat text

#### Scenario: Distinguish delivery paths

- **WHEN** an external runtime receives instructions as a first prompt block
- **THEN** the panel identifies context delivery and keeps that block distinct from the user input
- **AND** subsequent reuse identifies the existing session without suggesting a repeated setup or claiming knowledge of the provider request

#### Scenario: Join after setup

- **WHEN** the operator joins mid-turn or an observation is missing, redacted or incomplete
- **THEN** the affected stage says why comparison is unavailable and does not report a match, mismatch or missing prompt without evidence
- **AND** a later complete Pi request remains independently inspectable

### Requirement: Keep the view temporary

The dashboard SHALL bound the live view, mark gaps and discard the view on close, conversation change, navigation away or reload. **Clear** MUST remove displayed diagnostics without stopping observation, affecting another viewer or modifying chat history.

#### Scenario: Clear a long trace

- **WHEN** older entries are evicted or data is truncated
- **THEN** the panel identifies the loss and remains responsive
- **AND** after Clear, the panel shows only new activity until the operator closes it

#### Scenario: Reconnect or leave

- **WHEN** the live connection breaks and observation resumes
- **THEN** the panel marks the interruption and makes no claim to recover missed traffic
- **AND** switching chats clears the trace, closes the subscription and ignores late events for the previous chat

### Requirement: Show MCP calls as agent activity

In Web and Telegram threads in Chats, each Gateway MCP call SHALL appear on the left with the agent at its position in the conversation. A named row MUST show only the server name, exact remote tool name and current status from `system/turn-api`. The values MUST use spacing without a middle dot or other separator. Rows MUST be read-only and offer no expansion.

#### Scenario: An agent calls the same tool twice before replying

- **WHEN** an agent makes two calls to `craft_write` on `craft` before sending its first text
- **THEN** the user message stays on the right and two separate rows appear on the left before the reply in call order
- **AND** each status updates in its own row without duplicating a call or moving it under the reply

#### Scenario: A call needs review

- **WHEN** an MCP call awaits a decision in Chats
- **THEN** the activity row shows the names and a pending status while the separate permission request retains the safe arguments and one-time choices
- **AND** after resolution the row shows the outcome without arguments, results or permission controls

#### Scenario: A turn ends without an assistant message

- **WHEN** the agent calls a tool and the turn ends without assistant text
- **THEN** the call remains on the left before the turn outcome without creating an empty assistant message
- **AND** an unknown outcome is distinguishable from a failed, declined or completed call

#### Scenario: Inspect a long name on a phone

- **WHEN** the operator reopens a thread with long server and tool names at mobile width
- **THEN** the three values wrap within the thread and remain readable without scrolling the page horizontally
- **AND** supplied punctuation stays intact and the interface adds no separator to visible or accessible text

#### Scenario: Review activity without names

- **WHEN** a call has no recorded identity
- **THEN** Chats shows the existing generic MCP activity and available status on the left without guessing either name
