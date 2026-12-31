# system/acp-sessions Specification

## Purpose

Define how the daemon runs a configured ACP v1 agent for a conversation and preserves the distinction between agent context and gateway history.

## Requirements

### Requirement: Start a live ACP connection on demand

The daemon SHALL resolve the bound runtime on the host using `system/runtime-discovery`, check the absolute workspace is an accessible directory and launch only that definition with literal arguments. It MUST negotiate ACP v1 over UTF-8 newline-delimited JSON-RPC 2.0 on stdio, keep stderr separate and advertise only implemented capabilities. Compatibility checks remain governed by `system/acp-connection`.

#### Scenario: First send to a configured agent

- **WHEN** a live turn needs a new process
- **THEN** the first request is `initialize` with integer `protocolVersion: 1`, client identity and capabilities
- **AND** session setup waits for a valid correlated version 1 response, irrespective of past check results

#### Scenario: Invalid host environment

- **WHEN** the current configuration is unsafe, the runtime is missing or the workspace is inaccessible
- **THEN** execution fails with a specific safe error before launching any program
- **AND** the daemon never substitutes another runtime or its own working directory

#### Scenario: Initialization fails

- **WHEN** the process fails to launch, selects another version, violates framing or times out
- **THEN** the daemon releases the failed connection and reports the cause without sending a session request or exposing process output

#### Scenario: Provider access is required

- **WHEN** initialization, setup or prompting returns ACP error `-32000`
- **THEN** the daemon reports `auth_required` and leaves provider authentication on the host
- **AND** it neither starts a login flow nor interprets the error as loss of context

### Requirement: Isolate session context by conversation

Each conversation SHALL have at most one current session. For an initial live prompt the daemon MUST call `session/new` with the bound absolute `cwd` and `mcpServers: []`. It MUST use the returned opaque session ID for subsequent turns in that context. Session identity MUST be scoped to the owning conversation, daemon, runtime definition and environment revision.

#### Scenario: Two chats share a runtime

- **WHEN** an operator alternates between two conversations for the same agent
- **THEN** each uses its own context and later prompts use that conversation's current session
- **AND** a notification for a different session cannot change either transcript through the wrong connection

#### Scenario: Runtime definition changes under the same ID

- **WHEN** a subsequent turn finds that the launch definition for the same runtime ID changed
- **THEN** the daemon retires the old process and reports that the old context cannot be reused
- **AND** it sends neither the previous session ID nor a prompt to the replacement without the fresh-context decision

### Requirement: Restore the agent's own session

After process loss the daemon SHALL negotiate capabilities again. With a matching binding and saved session ID it MUST prefer `session/resume` when `agentCapabilities.sessionCapabilities.resume` is present and non-null, otherwise use `session/load` only if `agentCapabilities.loadSession` is true. Both requests MUST carry the saved ID, original `cwd` and empty MCP server list. Only a successful setup permits prompting.

#### Scenario: Resume without replay

- **WHEN** the new connection supports both recovery methods
- **THEN** a successful resume continues the same session and dispatches the new prompt once without loading or sending history

#### Scenario: Load with history replay

- **WHEN** only loading is supported and the agent sends earlier messages and tool updates before its load response
- **THEN** none of those updates become new messages, live activity or permission grants
- **AND** the daemon waits for the response before sending the new prompt

#### Scenario: Recovery is unavailable

- **WHEN** neither method is supported or recovery definitively reports the saved session missing, such as `-32002` with matching `data.sessionId`
- **THEN** the daemon reports context loss to `system/turn-api` without creating another session or sending a prompt

#### Scenario: Recovery is inconclusive

- **WHEN** recovery times out, the connection drops or a missing resource cannot be identified as the saved session
- **THEN** the saved binding remains eligible for a later recovery attempt and no fresh session is started

### Requirement: Start fresh only for a confirmed pending turn

The daemon MUST require the decision defined by `system/turn-api` to replace an unrecoverable session. It SHALL create a new session for the same conversation and send only the pending user's text. It MUST NOT supply earlier messages, summaries, tool results, permissions or the retired session ID as context.

#### Scenario: A fresh session succeeds

- **WHEN** the operator confirms the pending turn and the binding remains valid
- **THEN** the agent receives one `session/new` followed on success by one `session/prompt` containing only that message
- **AND** the next turn uses the new context and ignores late events for the retired session

### Requirement: Stream an ACP v1 prompt turn

The daemon SHALL send `session/prompt` with the active `sessionId` and a text content block. It MUST process ordered `session/update` notifications separately from the correlated response and forward user-visible text and tool progress. It MUST keep agent thoughts, echoed user chunks, raw tool payloads and private metadata out of the transcript. Only one prompt can be outstanding per conversation.

#### Scenario: Text and tools interleave

- **WHEN** the agent interleaves `agent_message_chunk`, `tool_call` and `tool_call_update` notifications
- **THEN** text accumulates in order respecting supplied message IDs, and updates patch only the matching tool call by ID
- **AND** an omitted optional field preserves the previous value and a new message ID starts a distinct message

#### Scenario: Agent finishes or reaches a limit

- **WHEN** the prompt response reports `end_turn`, `max_tokens`, `max_turn_requests`, `refusal` or `cancelled`
- **THEN** all preceding visible updates are accounted for and the exact stop reason is retained, even for an empty answer
- **AND** reaching a limit never causes automatic resubmission or context replacement

#### Scenario: Agent sends unrelated updates

- **WHEN** a session reports optional state outside a prompt, an unknown notification or an unsupported content block
- **THEN** the daemon neither invents an assistant answer nor treats the update as completion or permission to act

### Requirement: Resolve permission requests explicitly

The daemon SHALL correlate each `session/request_permission` request with its session, prompt and offered options. Only an explicit valid decision can produce `outcome: "selected"` with the offered `optionId`. Abandoned or expired requests MUST resolve without approval. The daemon MUST NOT advertise client filesystem or terminal access or execute unadvertised operations.

#### Scenario: Multiple pending requests

- **WHEN** two permission requests are answered in reverse order
- **THEN** each response reaches only its original JSON-RPC request and includes the chosen option ID unchanged
- **AND** a duplicate choice or a choice for another turn cannot approve an operation

#### Scenario: Client cannot authorize an operation

- **WHEN** a permission expires, lacks a safe reviewable description or belongs to an inactive turn
- **THEN** the request receives a cancelled outcome while the connection remains usable and no option is selected

### Requirement: Cancel and release bounded work

Stopping an active prompt SHALL send a `session/cancel` notification and resolve all outstanding permission requests with the `cancelled` outcome. The daemon MUST continue processing final updates until the prompt settles. It MUST bound process count, output, setup, turn lifetime, idle retention and shutdown, and reap process groups on eviction, failure or shutdown.

#### Scenario: Cancel during permission review

- **WHEN** a cancellation arrives while tools await decisions
- **THEN** all pending requests receive cancelled outcomes, subsequent approvals are refused and the notification expects no reply
- **AND** a final tool update before the original prompt's `cancelled` response is accepted

#### Scenario: Agent ignores cancellation or exits mid-prompt

- **WHEN** the process exits without a result or exceeds the cancellation grace period
- **THEN** the daemon releases the process and reports an unknown outcome for a possibly executed prompt without claiming confirmed cancellation

#### Scenario: Idle session is evicted

- **WHEN** an idle connection is retired
- **THEN** the daemon uses `session/close` only when advertised, closes the pipes and releases the process without deleting saved session history
- **AND** unrelated chats and runtime checks remain usable

### Requirement: Discover optional steering on the live ACP connection

The daemon SHALL determine whether the current ACP v1 process advertises `_meta.steering.supported` and supports returning unused input to the client without starting a turn. Only a compatible active connection can receive `_session/steering`. Missing or insufficient support MUST leave the original prompt usable and allow Queue fallback. A runtime check alone MUST NOT authorize steering.

#### Scenario: Change capability on restart

- **WHEN** a process that supported steering is replaced by one with no steering advertisement or no verified client-owned fallback
- **THEN** the gateway receives the current limitation and a qualifying follow-up uses Queue
- **AND** the daemon sends no steering method, cancellation or concurrent prompt

### Requirement: Steer the active prompt without replacing it

For eligible input the daemon SHALL send a text correction to the same running ACP session, serialized in arrival order, with `_meta.steering.idleBehavior` set to `promptRequired`. The original `session/prompt` MUST retain responsibility for progress, stop reason and completion. A correction MUST NOT start another session, cancel work, satisfy a permission, grant fresh context or extend the turn deadline.

#### Scenario: Agent accepts a correction

- **WHEN** the adapter returns `injected`
- **THEN** the daemon reports the specific input as consumed, continues tracking the original prompt and reports a single terminal result
- **AND** later corrections cannot displace the request that initiated the turn

#### Scenario: Prompt is already finishing

- **WHEN** the adapter returns `promptRequired` or the daemon establishes that the request was never sent
- **THEN** the daemon reports non-consumption for normal dispatch under `system/turn-api`
- **AND** it never submits a replacement prompt on its own

#### Scenario: Agent response is inconclusive

- **WHEN** a request might have reached the agent but its outcome is missing, malformed or indicates an unexpected autonomous turn
- **THEN** the daemon reports uncertainty, prevents reuse of an unsafe session and does not repeat the correction
- **AND** a diagnostic or unrecognized response cannot be interpreted as permission to queue it again
