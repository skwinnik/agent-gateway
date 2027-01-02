# Spec Delta

## MODIFIED Requirements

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
- **AND** Pi is described as having no file editing tools, while external programs retain the warning that they can change files on the host

#### Scenario: Resolve a provider authentication failure

- **WHEN** a turn reports `auth_required`
- **THEN** Chats directs the operator to **Providers** in Gateway for `builtin:pi` and to provider setup in the daemon account for external runtimes, including a custom `pi`
- **AND** the guidance follows the chat's original runtime even if the agent has since moved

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

## ADDED Requirements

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
