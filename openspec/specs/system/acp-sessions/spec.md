# system/acp-sessions Specification

## Purpose

Define how the daemon runs a configured ACP v1 agent for a conversation and preserves the distinction between agent context and gateway history.

## Requirements

### Requirement: Start a live ACP connection on demand

The daemon SHALL resolve the bound runtime on the host using `system/runtime-discovery`, resolve and verify the workspace for the session and launch only that definition with literal arguments. It MUST negotiate ACP v1 over UTF-8 newline-delimited JSON-RPC 2.0 on stdio, keep stderr separate and advertise only implemented capabilities. Compatibility checks remain governed by `system/acp-connection`.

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
- **THEN** the daemon reports `auth_required` and uses the configured provider for built-in Pi and leaves external provider authentication on the host
- **AND** it neither starts a login flow nor interprets the error as loss of context

#### Scenario: Launch in a host directory

- **WHEN** a Pi or external session uses Host path
- **THEN** the daemon verifies that the selected absolute path is an accessible directory and uses it as both process and ACP working directory
- **AND** a missing or inaccessible directory fails with `workspace_unavailable` without creating it or switching to Scratch

### Requirement: Isolate session context by conversation

Each conversation SHALL have at most one current session. For an initial live prompt the daemon MUST call `session/new` with the bound absolute `cwd` and the session-specific `mcpServers` list defined below. It MUST use the returned opaque session ID for subsequent turns in that context. Session identity MUST be scoped to the owning conversation, daemon, runtime definition and environment revision.

#### Scenario: Two chats share a runtime

- **WHEN** an operator alternates between two conversations for the same agent
- **THEN** each uses its own context and later prompts use that conversation's current session
- **AND** a notification for a different session cannot change either transcript through the wrong connection

#### Scenario: Runtime definition changes under the same ID

- **WHEN** a subsequent turn finds that the launch definition for the same runtime ID changed
- **THEN** the daemon retires the old process and reports that the old context cannot be reused
- **AND** it sends neither the previous session ID nor a prompt to the replacement without the fresh-context decision

### Requirement: Restore the agent's own session

After process loss the daemon SHALL negotiate capabilities again. With a matching binding and saved session ID it MUST prefer `session/resume` when `agentCapabilities.sessionCapabilities.resume` is present and non-null, otherwise use `session/load` only if `agentCapabilities.loadSession` is true. Both requests MUST carry the saved ID, original `cwd` and a newly scoped MCP list for current access. Only a successful setup permits prompting.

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

#### Scenario: Recover after access changes

- **WHEN** a process resumes or loads an existing chat after its agent's tool choices changed
- **THEN** the program receives the current session catalog, the original workspace and existing instruction delivery
- **AND** recovery cannot replay any previous invocation, reopen a prior approval or use the retired connection

### Requirement: Start fresh only for a confirmed pending turn

The daemon MUST require the decision defined by `system/turn-api` to replace an unrecoverable session. It SHALL create a new session for the same conversation and apply the original instruction snapshot and send only the pending user input. It MUST NOT supply earlier messages, summaries, tool results, permissions or the retired session ID as context.

#### Scenario: A fresh session succeeds

- **WHEN** the operator confirms the pending turn and the binding remains valid
- **THEN** the agent receives one `session/new` followed on success by one `session/prompt` carrying that message with the applicable instruction delivery
- **AND** the next turn uses the new context and ignores late events for the retired session
- **AND** Scratch gets a new empty directory while Host path keeps its configured directory

### Requirement: Stream an ACP v1 prompt turn

The daemon SHALL send `session/prompt` with the active `sessionId` and the original text block, prefixed only when required by context delivery. It MUST process ordered `session/update` notifications separately from the correlated response and forward user-visible text and tool progress. It MUST keep agent thoughts, echoed user chunks, raw tool payloads and private metadata out of the transcript. Only one prompt can be outstanding per conversation.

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

### Requirement: Give each Scratch session its own temporary directory

For Scratch, every daemon SHALL create a private directory under its local OS temporary directory for each new ACP session, for Pi and external runtimes alike. The process and ACP setup MUST use the same absolute `cwd`. Warm turns, resume and load MUST reuse that session's path. A turn, a process restart or a reconnect alone MUST NOT change the workspace.

#### Scenario: Run two sessions for the same agent

- **WHEN** two Web or Telegram conversations start Scratch sessions on the same agent
- **THEN** their initial working directories are empty and distinct
- **AND** a file written in one working directory is absent from the other and remains in the first on the next warm turn

#### Scenario: Recover after eviction or restart

- **WHEN** the daemon resumes or loads a Scratch session after closing the original process
- **THEN** it starts the replacement process in the original directory and passes that path with the saved session ID
- **AND** existing files remain available and no other session's directory is reused

#### Scenario: Recover after temporary files disappear

- **WHEN** the OS has removed the Scratch directory and the daemon can verify its saved location
- **THEN** the daemon recreates an empty private directory at that same path and attempts normal session recovery
- **AND** an unsafe, substituted or inaccessible location fails with `workspace_unavailable` without launching a process or silently starting fresh

#### Scenario: Release a temporary directory

- **WHEN** setup fails before a new session is bound or a confirmed replacement retires the prior session
- **THEN** cleanup is limited to the abandoned or retired session's own Scratch directory
- **AND** it preserves recoverable sessions, Host path directories and private session records

### Requirement: Apply the chat's native system prompt

The daemon SHALL inspect the live ACP v1 initialization result using `system/acp-connection`. With supported instructions it MUST send `systemPrompt` with a single text block and mode `append` for Append or `override` for Replace on `session/new`, `session/resume` and `session/load`. Without instructions it MUST omit that field and any prompt prefix.

#### Scenario: Recover a native prompt

- **WHEN** a configured agent changes its instructions after a chat starts and the chat later resumes or loads
- **THEN** the setup uses the same original text and mode as the first session
- **AND** only user input is present in the subsequent prompt

#### Scenario: A live runtime supports Append only

- **WHEN** the current process advertises Append only and the conversation requires Replace
- **THEN** setup fails before the user prompt with a safe unsupported-mode error, even after a previous check supported Replace
- **AND** the daemon does not silently append or resend as user context

#### Scenario: A program rejects an advertised mode

- **WHEN** the runtime rejects a supplied system prompt or can no longer apply a previously native mode on recovery
- **THEN** the daemon preserves the binding for a later attempt and does not retry without instructions or start fresh automatically

### Requirement: Prefix only the first prompt when system prompts are unavailable

If live initialization succeeds without system prompt support and instructions exist, a new session SHALL receive a single `session/prompt` with the chat's instruction text as the first text block and the unchanged user input as the second. The daemon MUST omit `systemPrompt`. It MUST NOT repeat the prefix on reuse, resume, load, steering or reconnection. There MUST be no separate instruction turn.

#### Scenario: Send two messages and recover

- **WHEN** a chat starts on a runtime with no system prompt capability, receives a follow-up and then resumes or loads after eviction
- **THEN** only the first prompt of the new session contains the instruction block and later prompts carry just their original input
- **AND** the transcript contains no synthetic user message, including during load replay

#### Scenario: Accept fresh context in the same chat

- **WHEN** a missing session is confirmed and the operator authorizes fresh context after editing the agent
- **THEN** the replacement session receives the original chat's instructions once before the pending message in the same prompt
- **AND** a duplicate confirmation or progress reconciliation cannot send a second prompt

#### Scenario: Preserve attributed input

- **WHEN** a Telegram message starts a new session on a program without native support
- **THEN** the second block retains the normal sender attribution and user text
- **AND** later queued messages and injected corrections never gain a repeated prefix

### Requirement: Observe actual instruction delivery

For a subscribed conversation under `system/runtime-debug-api`, the daemon SHALL identify session creation, recovery, confirmed replacement or warm reuse for Pi and external runtimes. It MUST report observed live capabilities, setup requests and results, prompt blocks in order and the actual delivery method, subject to the Debug disclosure rules. Observation MUST NOT trigger extra ACP requests or instruction delivery.

#### Scenario: Inspect native setup and reuse

- **WHEN** a program advertises override and the chat requires Replace
- **THEN** the observer sees the advertised modes, the original override block in `session/new`, the correlated result and the subsequent `session/prompt` containing user input
- **AND** a warm follow-up reports reuse and only its actual prompt without a fabricated setup request
- **AND** a later native resume or load shows its actual instruction block and distinguishes load replay from new output

#### Scenario: Inspect context delivery

- **WHEN** initialization succeeds without system prompt support and the chat has instructions
- **THEN** the observer sees setup without `systemPrompt` and the separate instruction and user blocks on the first prompt
- **AND** recovery and reuse show no duplicate block while a confirmed fresh session shows delivery once again

#### Scenario: Observe setup failure

- **WHEN** a live program advertises only Append and the chat requires Replace
- **THEN** the observer sees the capability mismatch and safe failure before prompting
- **AND** no prompt or model request is reported as sent

### Requirement: Observe both directions of live ACP traffic

While subscribed, the daemon SHALL expose ordered, sanitized requests, notifications and responses for the observed turn, with direction, method, correlation, timing and available payload. The stream MUST distinguish text chunks, tool updates, permission requests and decisions, steering, cancellation and terminal status. Existing execution, transcript filtering and permission semantics MUST remain unchanged.

#### Scenario: Correlate requests in both directions

- **WHEN** the runtime interleaves assistant chunks and tool updates with two permission requests resolved in reverse order
- **THEN** the observer can match each decision to its request and each update to its tool or message, even if the two RPC directions reuse an ID
- **AND** hidden reasoning, private metadata and unsafe tool fields remain excluded

#### Scenario: Inspect a correction and a stop

- **WHEN** a running turn receives a steering correction, a cancellation and a final update before its prompt settles
- **THEN** the observer can distinguish the correction result, cancellation notification, final update and original prompt's stop reason
- **AND** no observer action changes which inputs are queued or sent

#### Scenario: Reject ambiguous evidence

- **WHEN** the runtime emits an unrelated session update, invalid frame or unsafe error and then disconnects
- **THEN** the inspected turn receives no content from a different session and no raw failure output
- **AND** the actual failure or unknown outcome remains distinct from confirmed cancellation

### Requirement: Supply only the daemon's session MCP server

For both Built-in and external ACP programs the daemon SHALL send `mcpServers: []` on setup without enabled tools. Otherwise it MUST supply one daemon-controlled local MCP server scoped to the session catalog in `system/mcp-tool-execution`. No external endpoint settings, credentials or operator-supplied launch commands may cross ACP setup. Tool configuration changes MUST NOT force a fresh conversation or invalidate a saved session binding.

#### Scenario: Start or explicitly replace a context

- **WHEN** a program opens a new or confirmed fresh session with enabled tools
- **THEN** it receives only the current local server, can list tools during setup and cannot execute them until the corresponding prompt is authorized
- **AND** external programs supporting only stdio MCP can use that server

#### Scenario: Keep warm sessions isolated

- **WHEN** the same process serves another authorized turn in the same conversation
- **THEN** the local server associates calls with that active turn only and enforces current access even if the program retained an older catalog
- **AND** cancellation ends that turn's invocation rights and closing or evicting the process releases its local connection

#### Scenario: Fail to establish the required server

- **WHEN** the daemon cannot prepare the server or the program rejects MCP during setup
- **THEN** the daemon reports a safe setup error before prompting, preserves any recoverable binding and never silently retries with tools removed
