# Spec Delta

## ADDED Requirements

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
