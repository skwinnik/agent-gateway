# Spec Delta

## ADDED Requirements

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
