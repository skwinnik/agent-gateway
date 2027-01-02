# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
