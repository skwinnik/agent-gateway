# Spec Delta

## REMOVED Requirements

### Requirement: Test a conversation with simulated replies

**Reason**: The dashboard now sends live turns to the selected agent. Demo mode would obscure whether a prompt can affect the workspace.

**Migration**: Keep saved Demo labels and the simulation endpoint in `system/conversation-api`. Use the live workflow below for dashboard sends. Explain the change before the first live send in existing conversations.

## ADDED Requirements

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
