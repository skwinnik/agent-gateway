# Spec Delta

## MODIFIED Requirements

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
