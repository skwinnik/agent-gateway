# Spec Delta

## ADDED Requirements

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
