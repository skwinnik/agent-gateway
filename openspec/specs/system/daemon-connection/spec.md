# system/daemon-connection Specification

## Purpose

Define how the gateway establishes a daemon's identity and tracks its live connection across installation, disconnection and key replacement.

## Requirements

### Requirement: Establish a versioned outbound connection

Enrollment and daemon registration connections in both launch modes MUST use outbound WSS with TLS certificate and hostname verification. Both peers SHALL agree on a supported protocol version before exchanging credentials. The host MUST require no public listener.

#### Scenario: An incompatible peer answers

- **WHEN** TLS verification fails or the peer does not negotiate a supported version
- **THEN** the client fails the connection without transmitting a setup token or daemon key

#### Scenario: Endpoint redirects

- **WHEN** the endpoint responds with an HTTP redirect
- **THEN** the client reports the redirect without following it or forwarding credentials

### Requirement: Support host-supplied handshake headers

The host SHALL apply its custom HTTP headers to every opening handshake in either mode, including enrollment and reconnect. The gateway MUST require no proxy header configuration. Clients MUST keep header values out of application messages and reserve the WebSocket framing and routing headers.

#### Scenario: Proxy requires two credentials

- **WHEN** the operator supplies `Authorization` and a second custom header whose value contains a colon
- **THEN** each handshake carries both values intact
- **AND** the daemon authenticates separately inside the established connection

#### Scenario: Invalid header input

- **WHEN** a header is malformed, contains a line break, duplicates a name ignoring case or overrides `Host`, `Connection`, `Upgrade` or `Sec-WebSocket-*`
- **THEN** the invoking command fails before sending any request and identifies the problem without printing the value

#### Scenario: Proxy rejects access

- **WHEN** the HTTP upgrade returns 401 or 403
- **THEN** the CLI reports a handshake rejection separately from a gateway credential failure and no enrollment occurs

### Requirement: Bind a single-use token to a daemon

The gateway SHALL accept a setup token only for enrollment of its assigned record before expiry. A successful exchange MUST consume the token and issue a new revocable daemon key and the authoritative daemon ID as one operation. The gateway MUST keep cleartext credentials out of persistent storage and logs.

#### Scenario: Concurrent redemption

- **WHEN** two clients present the same valid token concurrently
- **THEN** exactly one exchange succeeds and only that client receives the new key
- **AND** subsequent use of the token fails even after a gateway restart

#### Scenario: Unusable token

- **WHEN** a client presents an unknown, expired, superseded or consumed token
- **THEN** enrollment fails without creating a daemon, disclosing a key or changing a valid binding

#### Scenario: Replacement targets the wrong identity

- **WHEN** either command presents its saved daemon ID with a token for another record
- **THEN** the gateway rejects the exchange without consuming the token or replacing either key

### Requirement: Invalidate obsolete credentials and connections

The gateway MUST invalidate the former key and end access through connections using it when a replacement exchange commits. Explicit revocation MUST invalidate both the current key and outstanding setup tokens for the record.

#### Scenario: Old connection survives until rotation

- **WHEN** a replacement token is redeemed while the previous installation is connected
- **THEN** the gateway closes the previous connection and rejects the old key on future attempts
- **AND** the replacement can authenticate under the same ID

#### Scenario: Revocation with an outstanding token

- **WHEN** the operator revokes access after a setup token was issued
- **THEN** that token cannot enroll a host and the former key cannot authorize existing or new connections

### Requirement: Authenticate before registration

The daemon SHALL authenticate with its permanent key on each runtime connection and register only for the identity bound to that key. The gateway MUST base online status on a live, acknowledged registration. Neither enrollment nor authentication alone constitutes registration.

#### Scenario: Valid runtime connection

- **WHEN** the gateway accepts the key and the authenticated daemon registers
- **THEN** the gateway acknowledges registration for the bound daemon ID and tracks the live connection

#### Scenario: Reuse the same key across launch modes

- **WHEN** a daemon previously enrolled through `run` connects as a service or a configured service is stopped and the daemon connects through `run`
- **THEN** the new process authenticates and registers using the saved key and daemon ID without another enrollment or key rotation
- **AND** the handshake includes the saved proxy headers for that endpoint

#### Scenario: Out-of-order or mismatched request

- **WHEN** a peer attempts to register before authentication, supplies a setup token for authentication or claims another daemon's ID
- **THEN** the gateway rejects the request without changing the registered connection

### Requirement: Recover connectivity without repeated enrollment

After transport loss, the daemon SHALL reconnect with bounded backoff using its saved credentials and register again. A definitive key rejection MUST suspend automatic authentication attempts with that key and make the need for operator action visible.

#### Scenario: Gateway temporarily unavailable

- **WHEN** an established connection drops and the gateway later becomes available
- **THEN** the running daemon reconnects and registers under the same ID without a new setup token or an interactive login

#### Scenario: Stale disconnect arrives after reconnect

- **WHEN** a delayed close event for an old connection arrives after a newer registration for the same daemon
- **THEN** the gateway retains the new connection and its online status

#### Scenario: Revoked key on startup

- **WHEN** the gateway explicitly rejects the stored key
- **THEN** the daemon reports that replacement credentials are required without repeatedly retrying that key or triggering a service restart loop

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
