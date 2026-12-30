# Spec Delta

## ADDED Requirements

### Requirement: Negotiate agent management independently of registration

The gateway SHALL dispatch agent operations only on the current authenticated and acknowledged registration with negotiated agent management support. The daemon MUST reject operations received before registration. A peer without this support MUST retain the existing enrollment, registration, heartbeat and reconnect behavior. No agents, valid agent configuration or Registry access SHALL be required for registration.

#### Scenario: Either peer only supports the original protocol

- **WHEN** a new daemon connects to an older gateway or a new gateway accepts an older daemon
- **THEN** the pair can still enroll, register and reconnect over `agent-gateway.v1`
- **AND** neither peer attempts unsupported agent operations on that connection

#### Scenario: Credentials accepted before registration

- **WHEN** an agent operation arrives before the registration acknowledgment
- **THEN** the daemon executes no command, changes no files and discloses no candidate or configuration data

### Requirement: Correlate requests within one live connection

Each management request and reply MUST be bound to the selected daemon, the live connection that carried it and a unique outstanding request ID. The gateway SHALL bound pending work and wait times, discard unmatched or stale replies and end pending requests on disconnection, replacement, revocation or shutdown without replaying them.

#### Scenario: Concurrent operations finish in reverse order

- **WHEN** two management operations are outstanding on one connection and the second completes first
- **THEN** each caller receives the matching result and WebSocket heartbeat processing continues

#### Scenario: Replacement while a check is active

- **WHEN** a new connection replaces one carrying an outstanding operation and a delayed reply arrives from the former connection
- **THEN** the previous request ends without a confirmed result, the late reply is ignored and the new registration remains usable
- **AND** no work transfers to the replacement connection

#### Scenario: Revocation during an operation

- **WHEN** the gateway invalidates the credentials for a registered daemon
- **THEN** it releases the pending requests for that connection and stops dispatching to it
- **AND** the daemon cancels unfinished remote work on loss of that connection without cancelling independent local operations
