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

Pi MUST expose only the session tools granted under `system/mcp-tool-execution` and ignore local extensions, skills, prompt templates, project settings, `AGENTS.md`, `SYSTEM.md` and other discovered instructions. Append SHALL extend the assistant default. Replace SHALL supply exactly the given text as the sole system instructions for assistant responses. Pi MUST treat slash commands as ordinary input and MUST NOT launch separate title requests.

#### Scenario: Exercise a workspace with local instructions

- **WHEN** a workspace contains prompts and extensions, the agent has no enabled tools and the operator sends `/status` with Replace configured
- **THEN** the provider sees the exact override, no tool declarations and the literal user input
- **AND** no native local command, shell or filesystem tool runs even if requested by the model

#### Scenario: Retain the selected mode

- **WHEN** a chat using Append or Replace continues after compaction, resume or load
- **THEN** the next assistant request applies the same instructions once with the same mode and no discovered host context

#### Scenario: Enable only Gateway tools

- **WHEN** an agent with one Ask tool and one Allow tool starts in a workspace containing other tool definitions
- **THEN** Pi advertises only the two Gateway tools to the selected model with their descriptions and schemas
- **AND** Pi ignores host extensions and refuses arbitrary MCP server definitions or launch instructions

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

### Requirement: Observe the final provider request

For a live Debug subscription under `system/runtime-debug-api`, built-in Pi SHALL expose the sanitized body actually submitted for each Chat Completions call after all transformations. It MUST identify the parent ACP prompt, call order, purpose, method, safe destination, model, ordered messages and outgoing parameters. A request attempt alone MUST NOT be reported as proof of provider acceptance.

#### Scenario: Check an assistant request against the receiving endpoint

- **WHEN** the operator observes a Pi turn with multiline Replace instructions
- **THEN** the visible request matches the receiving endpoint's JSON for all disclosed fields, including the exact override as the single system message, prior context and final user input
- **AND** the trace omits authentication, extra header values and bootstrap secrets

#### Scenario: Observe default and appended instructions

- **WHEN** one conversation has no Gateway instructions and another has Append
- **THEN** the first assistant request shows Pi's default system content and the second shows that default followed by two line breaks and its own instruction text
- **AND** warm turns and restored sessions reflect the actual outgoing messages with the original instructions applied once

#### Scenario: Separate compaction from the reply

- **WHEN** Pi summarizes the history before answering a prompt
- **THEN** the observer sees a compaction request with its own instructions and outcome followed on success by a distinct assistant request with the resulting context
- **AND** if compaction fails before the assistant call, the trace contains no invented assistant request

### Requirement: Observe provider responses independently of ACP output

Pi SHALL report available HTTP status, timing, ordered safe streaming deltas, finish reason, usage when provided and terminal outcome for each observed call. It MUST distinguish partial content, cancellation, provider rejection and transport failure. Diagnostics MUST preserve the direct provider connection, request count, stream consumption, session persistence and ACP output.

#### Scenario: Compare a successful stream with runtime output

- **WHEN** the provider returns two text deltas, a finish reason and usage
- **THEN** the observer can inspect both deltas and their order, time to first content, duration, finish reason and reported token counts alongside the corresponding ACP events
- **AND** a missing usage record remains unavailable without an invented count

#### Scenario: A provider rejects the request or the connection fails

- **WHEN** a provider returns HTTP 401 with sensitive content or the connection fails before receiving headers
- **THEN** the former reports the status and a safe authentication failure and the latter reports a transport failure without a fabricated status
- **AND** no raw response error, credential, redirected request or additional diagnostic request results

#### Scenario: Attach or detach while a warm child is active

- **WHEN** a viewer joins an existing Pi stream and leaves before cancellation
- **THEN** the viewer can observe subsequent safe output for that call and the beginning is marked unobserved
- **AND** changing observation or losing the diagnostic channel never restarts the session, delays cancellation, duplicates output or changes the prompt result

### Requirement: Complete model tool calls within one prompt

Pi SHALL handle model tool calls through the session MCP server and continue the same prompt with the corresponding tool results. It MUST preserve ordered text and tool updates, bound the number of rounds and honor cancellation, time and output limits. Summarization, replay and recovery MUST NOT execute tools. Sessions created before tool support MUST remain readable.

#### Scenario: Continue after a tool call

- **WHEN** the provider streams text and tool requests with fragmented arguments and separate call IDs
- **THEN** Pi assembles each complete invocation once, reports safe ACP tool progress and returns each result or refusal to the model under its original call ID
- **AND** later assistant text is streamed in order and the original prompt has a single final stop reason

#### Scenario: Reject invalid or repeated work

- **WHEN** a provider asks for an unknown tool, sends invalid arguments or repeats an invocation ID in the same prompt
- **THEN** Pi does not execute that request and exposes a bounded failure
- **AND** reaching the round limit ends the turn with `max_turn_requests` without another provider request

#### Scenario: Stop while awaiting an invocation

- **WHEN** cancellation arrives during review or while a tool runs
- **THEN** Pi cancels outstanding work and starts no further call or model request for that prompt
- **AND** cancellation cannot turn an uncertain remote outcome into a confirmed success or undo

#### Scenario: Restore a completed tool exchange

- **WHEN** a saved chat is compacted, resumed or loaded after a tool exchange
- **THEN** the provider can continue with coherent conversation context and the current tool selection
- **AND** replay emits no raw tool data, pending decisions or new invocations and the private session stores no MCP credentials
