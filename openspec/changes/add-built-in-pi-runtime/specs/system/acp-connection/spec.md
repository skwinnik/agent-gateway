# Spec Delta

## ADDED Requirements

### Requirement: Report system prompt modes from initialization

A successful explicit check on a capable daemon SHALL report `instructionModes` from `agentCapabilities.sessionCapabilities.systemPrompt`. A present non-null capability MUST include `append`, with `replace` only when `mode.override` is also present and non-null. Missing or null system prompt support MUST yield an empty array. A failed check MUST NOT imply an empty array.

#### Scenario: Check both supported shapes

- **WHEN** a program advertises `systemPrompt: {}` and another advertises `systemPrompt: {mode: {override: {}}}`
- **THEN** the former reports only Append and the latter reports Append and Replace
- **AND** neither check creates a session, attempts authentication or sends content to a provider

#### Scenario: Distinguish absence from an inconclusive check

- **WHEN** one valid ACP v1 result omits the capability and a second program times out
- **THEN** the former reports success with no supported modes and the latter reports timeout with unknown support
- **AND** neither result substitutes for live negotiation
