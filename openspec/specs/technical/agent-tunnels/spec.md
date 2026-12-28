# technical/agent-tunnels Specification

## Purpose

Define the authenticated reverse transport and minimal AHP connection lifecycle implementing `business/agent-tunnels`, independently of session management and runtime drivers.

## Requirements

### Requirement: Reverse authenticated transport

Agents SHALL initiate WSS to the saved gateway origin on port 443 at exact `/api/agent/tunnel`. The gateway SHALL accept WebSocket transport while acting as AHP client; the agent SHALL act as AHP server. Only a committed fresh admission under `technical/agent-request-authentication` and current enabled registration SHALL permit upgrade and identity association.

#### Scenario: Signed upgrade succeeds

- **WHEN** an enabled enrolled agent sends a valid fresh signed WebSocket upgrade
- **THEN** the gateway returns 101, associates the connection with the verified registry identity and initiates AHP
- **AND** an ID or backend name in AHP cannot change that identity

#### Scenario: Failure before installation

- **WHEN** authentication, nonce commit, handshake validation or the final current-registration check fails, or shutdown begins before installation
- **THEN** no live tunnel is installed and an existing tunnel is not superseded
- **AND** any already committed nonce remains spent

### Requirement: Reproducible AHP baseline

Compatibility SHALL target wire version `0.3.0` at `microsoft/agent-host-protocol` commit `47e5e83367002182b13cbd5acb6587790edda77a`, using `docs/specification/lifecycle.md`, `types/common/commands.ts` and `types/channels-root/state.ts`. Required shapes SHALL NOT follow mutable upstream pages implicitly.

#### Scenario: Pinned descriptor compatibility

- **WHEN** independent fixtures exercise initialization and nonempty root catalogues
- **THEN** they record the pinned revision and check required initialization fields and `AgentInfo` strings `provider`, `displayName`, `description` and the `models` array, including model entries against the pinned types
- **AND** missing or wrongly typed required fields fail readiness while valid optional metadata remains compatible

### Requirement: AHP root initialization

Every accepted connection SHALL use standard JSON-RPC AHP initialization offering only `0.3.0`, targeting `ahp-root://` with a nonempty client ID and initial root subscription. The gateway SHALL mark it ready only after a correlated result selects the offered version and supplies valid sequence values and a root snapshot. Transport reconnect SHALL initialize afresh.

#### Scenario: Minimal valid Host response

- **WHEN** the gateway sends `initialize` with `params.channel: "ahp-root://"`, `protocolVersions: ["0.3.0"]`, `clientId` and `initialSubscriptions: ["ahp-root://"]`
- **THEN** the Host echoes the request ID with `protocolVersion: "0.3.0"`, `serverSeq: 0` and `snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 0 }]`
- **AND** the empty backend catalogue does not fabricate a runtime or session

#### Scenario: Native root state

- **WHEN** a native peer supplies a nonempty `agents` array
- **THEN** the gateway validates standard backend descriptors and finite nonnegative safe-integer `serverSeq` and `fromSeq` with `fromSeq <= serverSeq`, requires the root snapshot, and tolerates unknown optional metadata without using it as authority
- **AND** it does not index sessions or dispatch operations based on the catalogue

#### Scenario: Unsupported or invalid initialization

- **WHEN** the Host receives an unsupported version offer
- **THEN** it returns standard error `-32005` with `data.supportedVersions`
- **AND** missing or malformed root state, an unoffered selected version, mismatched response ID or initialization timeout cannot establish gateway readiness

#### Scenario: Fresh connection after outage

- **WHEN** an agent reconnects after socket loss or gateway restart
- **THEN** fresh proof and initialization are required without an AHP `reconnect` request, session replay or execution restart

### Requirement: Standard protocol ping

The agent SHALL respond to JSON-RPC `ping` with root channel params and a matching ID with `result: null`, including before initialization and without subscriptions. A ready gateway SHALL send a correlated ping every 20 seconds and close the connection if no valid result arrives within 10 seconds. WebSocket control pong SHALL NOT satisfy AHP ping.

#### Scenario: Ping before initialization

- **WHEN** an independent client sends `ping` with `params: { channel: "ahp-root://" }` before initialization
- **THEN** the Host returns a matching JSON-RPC response with `result: null`

#### Scenario: Unresponsive AHP peer

- **WHEN** the peer returns only control pongs, a mismatched reply or no response to the outstanding AHP ping
- **THEN** the gateway closes the connection within the ping deadline and releases its pending request

### Requirement: Host detects a silent gateway

After initialization, the Host SHALL require a valid root AHP ping within 30 seconds of initialization or the last valid ping. Other traffic and WebSocket control frames SHALL NOT refresh this watchdog. Missing heartbeat SHALL remove readiness and trigger transient reconnection after socket cleanup.

#### Scenario: Gateway stops sending heartbeat

- **WHEN** an initialized gateway sends no valid root AHP ping, even while control frames or unrelated messages continue
- **THEN** the Host leaves ready state within 30 seconds and forcibly terminates the stale transport within another two seconds
- **AND** it retries with fresh proof; a stale watchdog cannot affect the replacement

### Requirement: Live credential expiry

An installed tunnel SHALL retain authority only while its verified certificate is valid. Both peers SHALL enforce expiry during live operation; the gateway SHALL revoke the generation at expiry and close with 4003, forcibly within two seconds. The Host SHALL pause until operator correction and explicit restart. Renewal and automatic reenrollment SHALL remain out of scope.

#### Scenario: Certificate expires while connected

- **WHEN** the verified certificate expires during initialization or ready operation
- **THEN** the gateway immediately removes its authority, prevents further readiness or protocol work and closes with 4003
- **AND** the Host pauses on its local expiry even if the close frame is lost, preserves local execution and cannot resume using the expired credential merely by restarting

#### Scenario: Replacement before expiry callback

- **WHEN** an old generation's expiry callback runs after replacement
- **THEN** it cannot revoke the replacement; the replacement enforces its own verified expiry

### Requirement: One current connection per identity

A newly accepted authenticated tunnel SHALL supersede the prior tunnel for that identity. Old callbacks SHALL NOT modify its replacement. A replaced peer SHALL receive close code 4001 and pause automatic retries. A connection failing initialization SHALL remove only itself; it SHALL NOT restore a superseded tunnel.

#### Scenario: Late old callback

- **WHEN** the old socket closes or its initialization completes after a replacement is installed
- **THEN** the replacement remains current and the old socket cannot become ready or remove it

#### Scenario: Competing Hosts

- **WHEN** a second valid Host connection replaces the first
- **THEN** the first pauses reconnects after code 4001 and both retain ownership of their existing local work

### Requirement: Bounded protocol processing

Peers SHALL accept ordered complete JSON-RPC objects in text messages only, with at most 64 KiB per message, 100 messages per second and 256 KiB queued outbound bytes per connection. Initialization SHALL finish within five seconds. The gateway SHALL hold at most two pending requests per connection. Compression SHALL be disabled.

#### Scenario: Invalid or excessive input

- **WHEN** a peer sends binary data, a batch, malformed JSON/envelope, oversized input or excessive message rate
- **THEN** the connection closes without readiness, unbounded buffering or a process crash

#### Scenario: Slow or incompatible peer

- **WHEN** initialization stalls or the outbound byte limit is exceeded
- **THEN** the connection closes and pending work settles within its deadline
- **AND** unknown requests receive method-not-found errors, optional notifications may be ignored within limits, and duplicate or late replies cannot satisfy another pending request

### Requirement: Bounded aggregate connections

The gateway SHALL cap live and initializing tunnels at 256 total and one current tunnel per identity. It SHALL retain at most 64 retired closing sockets, terminating excess immediately. Existing authentication limits SHALL continue to bound pending upgrades. Replacement at capacity SHALL release the old slot before installing its successor.

#### Scenario: Capacity reached

- **WHEN** a new identity attempts to connect at capacity
- **THEN** it receives HTTP 503 before upgrade as a retryable overload outcome without eviction of another identity or unbounded waiting
- **AND** a valid replacement for an existing identity can still complete within the same total limit

#### Scenario: Verification saturation

- **WHEN** an upgrade arrives while 64 agent verifications are active
- **THEN** it receives HTTP 503 without nonce admission or replacing a live tunnel
- **AND** the Host retries with fresh proof and normal backoff; a nonce committed before later tunnel-capacity rejection remains spent

### Requirement: Total Host dial deadline

Each Host connection attempt SHALL have one five-second total deadline starting before DNS and covering TCP, TLS and the HTTP upgrade response. Progress SHALL NOT reset it. Timeout SHALL cancel pending connection work, invalidate late callbacks and retry without overlapping attempts. Initialization SHALL have a separate five-second post-upgrade deadline.

#### Scenario: Stalled connection stage

- **WHEN** DNS, TCP, TLS or an unanswered HTTP upgrade prevents completion within five seconds
- **THEN** the Host aborts the attempt, destroys its sockets, cancels resolver work where supported and retries on the bounded schedule
- **AND** an uncancellable resolver completion cannot install a connection, mutate a newer attempt or prevent five-second process shutdown

### Requirement: Explicit Host supervisor

`agent-host tunnel --state-dir <absolute-directory>` SHALL use the saved identity without reenrollment and permit only one dial and one retry timer. Transient failures SHALL retry with exponential jittered delays from 0.5–1 second initially to 15–30 seconds at the cap, resetting after 60 seconds ready. Authentication, configuration, TLS trust and protocol failures SHALL pause retries until explicit restart.

#### Scenario: Transient outage

- **WHEN** connection attempts time out, receive overload HTTP 503, fail transiently or an established socket is lost
- **THEN** the Host retries with fresh proof within the bounded schedule and no overlapping attempts

#### Scenario: Terminal connection failure

- **WHEN** credentials or configuration are invalid, a redirect or authentication denial occurs, TLS trust fails, protocol negotiation fails, or close code 4001 or 4003 arrives
- **THEN** the Host reports a neutral reason, pauses retries, retains locally owned work and remains stoppable
- **AND** an explicit restart after correction or re-enable can attempt again

### Requirement: Neutral local lifecycle status

The Host SHALL emit bounded local stderr records on transitions through connecting, initializing, ready, retrying, paused, stopping and stopped. Retry records SHALL include a bounded delay and neutral reason category; pause records SHALL identify operator correction and explicit restart. Records SHALL contain no credentials, headers, IDs, peer payloads or raw transport errors.

#### Scenario: Operator distinguishes lifecycle outcomes

- **WHEN** initialization succeeds, overload or heartbeat loss triggers retry, or credentials, trust, authentication, protocol or replacement prevents automatic recovery
- **THEN** local records distinguish ready, retrying with delay and reason, and paused with neutral reason and restart guidance
- **AND** fixture assertions verify bounded output and absence of synthetic sensitive values without adding a remote status API or UI

### Requirement: Connection-independent ownership and shutdown

Connection loss, replacement, disable and gateway shutdown SHALL dispose only connection state, never cancel or restart Host-owned execution. SIGINT/SIGTERM SHALL prevent new attempts, cancel pending connection work, settle requests, remove listeners and timers, and close owned resources once within five seconds. Socket closure SHALL force termination after a two-second grace period.

#### Scenario: Owned execution continuity

- **WHEN** a real Host lifecycle owns one test-only job while WSS is severed, its connection is replaced and the gateway restarts
- **THEN** independent local observation shows the same job identity, continued progress, one start and one completion
- **AND** the fixture does not require a production driver or expose a remote execution API

#### Scenario: Signal at every connection phase

- **WHEN** SIGINT or SIGTERM arrives during dial, upgrade, initialization, heartbeat, retry delay or closing
- **THEN** shutdown completes within five seconds without later retries, leaked children, pending requests, timers or unhandled rejections
