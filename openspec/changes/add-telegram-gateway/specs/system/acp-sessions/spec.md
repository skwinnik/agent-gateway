# Spec Delta

## ADDED Requirements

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
