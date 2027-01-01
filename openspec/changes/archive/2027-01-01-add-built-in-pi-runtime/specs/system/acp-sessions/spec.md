# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
