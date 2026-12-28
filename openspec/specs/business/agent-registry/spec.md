# business/agent-registry Specification

## Purpose

Give one administrator a durable agent registry and a controlled way to invite independent agents, while preserving identity and access decisions through disconnects and restarts. Technical enforcement is specified in `technical/agent-registry-enrollment`.

## Requirements

### Requirement: Enrollment policy and invitation

The administrator SHALL be able to set the lifetime of new enrollment links and issue or revoke a link. A link SHALL enroll at most one agent before expiry and SHALL be shown to the administrator only when issued.

#### Scenario: Issue and use a link

- **WHEN** the administrator issues a link under the current lifetime and an agent completes enrollment before expiry
- **THEN** that link creates one registered agent and cannot enroll another

#### Scenario: Link becomes unusable

- **WHEN** the administrator revokes an unused link or its lifetime expires
- **THEN** an agent presenting it cannot enroll, and later registry views do not reveal its secret

### Requirement: Persistent agent identity

An enrolled agent SHALL keep its assigned identity across agent and gateway restarts. The registry SHALL list agents that are offline or disabled without treating a disconnect as deletion.

#### Scenario: Restart and inspect

- **WHEN** a registered agent disconnects or either process restarts
- **THEN** the administrator can still identify it in the registry and the agent can use its saved identity

### Requirement: Administrative disable control

The administrator SHALL be able to disable or re-enable a registered agent. A disabled agent SHALL remain listed, lose its current gateway connection and be ineligible for future agent access until re-enabled. Disabling SHALL leave locally owned work and saved relationships intact.

#### Scenario: Disable and re-enable

- **WHEN** the administrator disables an agent and later re-enables it
- **THEN** the registry shows the current state and the agent's eligibility changes without a new enrollment
- **AND** disable ends current connectivity without cancelling local work; re-enable permits a new connection without reviving the old one

#### Scenario: Disable result is not received

- **WHEN** disabling succeeds but the administrator does not receive its confirmation
- **THEN** the agent still loses gateway connectivity and remains disabled

### Requirement: Restricted enrollment information

Only the designated administrator SHALL see or manage enrollment defaults, links and registry records. Agent enrollment SHALL not disclose other registered agents or administrative information.

#### Scenario: Unauthorized inspection

- **WHEN** someone lacks current administrator access or presents only an agent credential
- **THEN** they receive no registry information or enrollment-management authority
