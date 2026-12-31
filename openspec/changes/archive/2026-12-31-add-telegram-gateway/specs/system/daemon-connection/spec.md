# Spec Delta

## MODIFIED Requirements

### Requirement: Negotiate live execution on a registered connection

For registration, a steering-capable daemon SHALL offer `agent-gateway.v1.sessions.steering`, `agent-gateway.v1.sessions`, `agent-gateway.v1.runtimes` and `agent-gateway.v1` in preference order. A capable gateway MUST select the highest common option. Both session variants include runtime management and require current authenticated, acknowledged registration for execution. Enrollment MUST retain the base protocol.

#### Scenario: Both peers support live sessions

- **WHEN** a new daemon registers with a new gateway
- **THEN** the negotiated sessions variant permits turn commands, streamed events, acknowledgements, decisions and cancellation alongside all existing runtime operations
- **AND** a long turn or a pending decision leaves heartbeats and unrelated runtime calls responsive

#### Scenario: Mixed versions

- **WHEN** either peer supports runtime management but lacks both session variants
- **THEN** registration, heartbeats, reconnects and runtime operations work over the runtime extension
- **AND** the gateway sends no execution commands on that connection and reports `unsupported_daemon` for live submissions

#### Scenario: Unregistered or obsolete connection

- **WHEN** an execution command arrives before registration acknowledgement or an event arrives from a superseded socket
- **THEN** the receiver performs no launch, approval, transcript mutation or disclosure in response

#### Scenario: Only one peer understands steering

- **WHEN** a gateway or daemon supports only the original sessions extension and its peer supports steering
- **THEN** they negotiate `agent-gateway.v1.sessions` and retain the original frames, text turns, decisions, recovery and cancellation
- **AND** eligible follow-ups use Queue without a steering frame or a new enrollment

## ADDED Requirements

### Requirement: Scope steering to a live turn and its session

Only peers using `agent-gateway.v1.sessions.steering` SHALL exchange steering capability and `sessions.steer` requests. Each request MUST carry a unique input ID, bounded text and the exact execution owner and session. The daemon MUST reject unrelated, obsolete or repeated input without injecting it again. A transport receipt MUST NOT imply the agent accepted the input.

#### Scenario: Deliver a correction

- **WHEN** the current gateway requests steering for an eligible live prompt
- **THEN** the daemon correlates the result with the original input and turn and reports the outcome from `system/acp-sessions`
- **AND** ordinary progress, permissions and cancellation remain available without exposing Telegram credentials to the host

#### Scenario: Receive a stale or duplicate request

- **WHEN** the daemon sees a reused input ID, a changed daemon generation, process, conversation, environment, session or turn, or an expired request
- **THEN** no second injection or new prompt occurs and work cannot move to another owner

### Requirement: Reconcile steering outcomes with ordered progress

The daemon SHALL report steering outcomes through the existing bounded, sequenced recovery contract. The gateway MUST accept each result once from the original owner. Neither peer may resubmit an unconfirmed correction after connection loss. If a definitive outcome cannot be recovered, the gateway MUST mark the input uncertain.

#### Scenario: Lose the acknowledgement

- **WHEN** a successful injection is followed by a connection loss before the result is acknowledged
- **THEN** the original owner can replay the outcome on reconciliation without another injection
- **AND** on recovery expiry the gateway retains confirmed data and never converts a possibly applied correction into queued work
