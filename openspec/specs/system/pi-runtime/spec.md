# system/pi-runtime Specification

## Purpose

Define the behavior of the built-in Pi process from ACP initialization through direct provider requests and durable conversation recovery.

## Requirements

### Requirement: Run an isolated assistant over ACP

The daemon SHALL launch the bundled Pi entry point as a child process and communicate with it over ACP v1 on stdio under `system/acp-sessions`. Pi MUST advertise only implemented capabilities, including Append, Replace, resume and load. It MUST support streamed text, cancellation, compaction and private session persistence. Initialization MUST work without a provider, prompt or login.

#### Scenario: Recover one of two conversations

- **WHEN** two chats use the same Pi agent and both processes are evicted
- **THEN** each saved session ID recovers only that conversation, including after daemon restart
- **AND** resume produces no replay and load replay adds no duplicate visible messages

#### Scenario: Keep session records independent of the workspace

- **WHEN** Pi runs with Scratch or Host path under `system/acp-sessions`
- **THEN** it keeps session records in private daemon storage outside the working directory
- **AND** clearing temporary files or sharing a host directory with another agent cannot select another conversation's session

#### Scenario: Stop a streamed reply

- **WHEN** a provider is streaming and the daemon sends `session/cancel`
- **THEN** Pi aborts the request, preserves delivered text and settles the original prompt once with the cancelled reason

### Requirement: Use only the configured assistant context

Pi MUST expose zero tools and ignore local extensions, skills, prompt templates, project settings, `AGENTS.md`, `SYSTEM.md` and other discovered instructions. Append SHALL extend the assistant default. Replace SHALL supply exactly the given text as the sole system instructions for assistant responses. Pi MUST treat slash commands as ordinary input and MUST NOT launch separate title requests.

#### Scenario: Exercise a workspace with local instructions

- **WHEN** a workspace contains prompts and extensions and the operator sends `/status` with Replace configured
- **THEN** the provider sees the exact override, no tool declarations and the literal user input
- **AND** no local command, shell or filesystem tool runs even if requested by the model

#### Scenario: Retain the selected mode

- **WHEN** a chat using Append or Replace continues after compaction, resume or load
- **THEN** the next assistant request applies the same instructions once with the same mode and no discovered host context

### Requirement: Call the selected model directly

Pi SHALL send OpenAI-compatible streaming Chat Completions requests from the daemon to the selected base URL with the supplied model ID and literal additional headers. It MUST use only the selected key, never substitute host credentials, expand configuration expressions, follow redirects with credentials or proxy inference through Gateway. No key or header value may persist in session data, local settings or diagnostics.

#### Scenario: Send the configured authorization

- **WHEN** the provider requires Bearer, API key, custom header or no model authentication
- **THEN** Pi respectively sends `Authorization: Bearer <key>`, `X-API-Key: <key>`, the configured field with prefix and key, or no generated credential
- **AND** independent proxy headers arrive once with their exact values, including literal `$NAME` and `!command` text

#### Scenario: Provider refuses the selected key

- **WHEN** a provider rejects authentication and includes sensitive request data in its error
- **THEN** the turn reports a safe authentication failure without raw output or retry with another key
- **AND** existing chat history and session identity remain available after credential repair
