# Spec Delta

## MODIFIED Requirements

### Requirement: Negotiate runtime management independently of registration

The gateway SHALL dispatch runtime operations only on the current authenticated and acknowledged registration with negotiated runtime management support. The daemon MUST reject operations received before registration. A peer without this support MUST retain the existing enrollment, registration, heartbeat and reconnect behavior. No runtimes, valid runtime configuration or Registry access SHALL be required for registration.

#### Scenario: Both peers support runtime management

- **WHEN** a daemon enrolls using `agent-gateway.v1` and offers only `agent-gateway.v1.runtimes` and `agent-gateway.v1` on its separate registration connection
- **THEN** a capable gateway selects `agent-gateway.v1.runtimes`
- **AND** after registration acknowledgment it can send `runtimes.list`, `runtimes.discover`, `runtimes.registry`, `runtimes.add`, `runtimes.replace`, `runtimes.check` and `runtimes.remove` using the runtime fields from `system/runtime-management-api`

#### Scenario: One peer runs the previous canary

- **WHEN** the only common protocol is `agent-gateway.v1` because one peer supports the retired `agent-gateway.v1.agents` extension and the other supports the runtime extension
- **THEN** both use the base protocol and the host can register, send heartbeats and reconnect
- **AND** the new gateway reports `unsupported_daemon` for remote runtime operations on such an online host without sending any RPC or attempting an `agents.*` fallback

#### Scenario: Either peer only supports the original protocol

- **WHEN** a new daemon connects to an older gateway or a new gateway accepts an older daemon
- **THEN** the pair can still enroll, register and reconnect over `agent-gateway.v1`
- **AND** neither peer attempts unsupported runtime operations on that connection

#### Scenario: Credentials accepted before registration

- **WHEN** a runtime operation arrives before the registration acknowledgment
- **THEN** the daemon executes no command, changes no files and discloses no candidate or configuration data

## ADDED Requirements

### Requirement: Negotiate live execution on a registered connection

For registration, a capable daemon SHALL offer `agent-gateway.v1.sessions`, `agent-gateway.v1.runtimes` and `agent-gateway.v1` in preference order. A capable gateway MUST select the highest common option. The sessions extension includes runtime management. Execution traffic MUST require both that extension and the current authenticated, acknowledged registration. Enrollment MUST retain the base protocol.

#### Scenario: Both peers support live sessions

- **WHEN** a new daemon registers with a new gateway
- **THEN** the sessions extension permits turn commands, streamed events, acknowledgements, decisions and cancellation alongside all existing runtime operations
- **AND** a long turn or a pending decision leaves heartbeats and unrelated runtime calls responsive

#### Scenario: Mixed versions

- **WHEN** either peer supports runtime management but lacks the sessions extension
- **THEN** registration, heartbeats, reconnects and runtime operations work over the runtime extension
- **AND** the gateway sends no execution commands on that connection and reports `unsupported_daemon` for live submissions

#### Scenario: Unregistered or obsolete connection

- **WHEN** an execution command arrives before registration acknowledgement or an event arrives from a superseded socket
- **THEN** the receiver performs no launch, approval, transcript mutation or disclosure in response

### Requirement: Bind execution traffic to its owner

Execution commands and events MUST be scoped to the authenticated daemon, its credential generation, the running daemon instance, conversation, environment and turn. The daemon SHALL accept only a configured runtime ID and bound workspace for launch, without command or environment overrides. Duplicate start commands for a turn MUST NOT cause another prompt.

#### Scenario: Duplicate or mismatched command

- **WHEN** the same turn ID arrives twice or is presented under a different binding
- **THEN** a matching duplicate returns the known state without executing again and a conflicting command is rejected

#### Scenario: Permission from a different conversation

- **WHEN** a control references a request ID belonging to another session or turn
- **THEN** the daemon rejects the control and leaves the original request unchanged

### Requirement: Recover progress after temporary transport loss

The daemon SHALL keep an active turn and bounded unacknowledged progress during a temporary WSS outage. Each turn event MUST have a monotonically increasing sequence. The gateway MUST acknowledge only contiguous durably committed events. A fresh registration by the same execution owner can reconcile a pending turn and replay only missing events. Runtime management RPCs retain their existing disconnection rules.

#### Scenario: Lost acknowledgement

- **WHEN** the gateway commits a chunk, loses the connection before acknowledging it and reconnects to the same daemon instance
- **THEN** the peers reconcile from the committed sequence and the transcript contains that chunk once
- **AND** the original prompt continues without another start command

#### Scenario: Turn completes during gateway restart

- **WHEN** the daemon finishes during the outage and reconnects within its retention window to a gateway with the original database
- **THEN** the gateway recovers missing updates and the final outcome in order, even if the original HTTP client is gone

#### Scenario: Missing sequence or exhausted recovery window

- **WHEN** an event gap cannot be filled, a buffer overflows or the disconnected turn exceeds the recovery deadline
- **THEN** the daemon stops abandoned work within a bounded interval and the gateway preserves all committed progress
- **AND** a possibly dispatched prompt without a confirmed result becomes `outcome_unknown` and is never resubmitted

### Requirement: Reject stale work and decisions

The gateway MUST reject reconciliation by a replacement daemon instance or credential generation. Both peers SHALL prevent expired, cancelled or superseded decisions from granting permission. Loss of authorization MUST end execution access immediately at the gateway. The daemon MUST stop affected work on explicit invalidation, definitive key rejection or expiry of its bounded disconnected lifetime.

#### Scenario: Host credentials are replaced during a turn

- **WHEN** a new installation authenticates for the same daemon ID with a replacement key
- **THEN** the old socket cannot publish progress and the replacement receives no outstanding prompt, buffered data or decision from that turn
- **AND** any unconfirmed execution is reported as unknown

#### Scenario: Permission is pending during a disconnect

- **WHEN** the daemon loses communication while waiting for a choice
- **THEN** no default approval is inferred and an expired request cannot be approved after reconnect
- **AND** a decision with uncertain delivery is never resent automatically
