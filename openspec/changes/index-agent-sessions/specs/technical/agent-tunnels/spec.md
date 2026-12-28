# Spec Delta

## MODIFIED Requirements

### Requirement: AHP root initialization

A fresh connection SHALL initialize standard AHP offering only `0.3.0`, targeting `ahp-root://` with a nonempty client ID and initial root subscription. Matching retained state SHALL permit standard `reconnect` under `technical/agent-session-index`. Readiness SHALL require a validated correlated handshake; catalogue and observation freshness SHALL be tracked separately.

#### Scenario: Minimal valid Host response

- **WHEN** the gateway sends `initialize` with `params.channel: "ahp-root://"`, `protocolVersions: ["0.3.0"]`, `clientId` and `initialSubscriptions: ["ahp-root://"]`
- **THEN** a new empty Host echoes the request ID with `protocolVersion: "0.3.0"`, `serverSeq: 0` and `snapshots: [{ resource: "ahp-root://", state: { agents: [] }, fromSeq: 0 }]`; a nonempty Host returns its current standard state and sequence
- **AND** the empty backend catalogue does not fabricate a runtime or session

#### Scenario: Native root state

- **WHEN** a native peer supplies a nonempty `agents` array
- **THEN** the gateway validates standard backend descriptors and finite nonnegative safe-integer `serverSeq` and `fromSeq` with `fromSeq <= serverSeq`, requires the root snapshot, and tolerates unknown optional metadata without using it as authority
- **AND** it discovers sessions and computes observation eligibility under `technical/agent-session-index`, without dispatching execution operations

#### Scenario: Unsupported or invalid initialization

- **WHEN** the Host receives an unsupported version offer
- **THEN** it returns standard error `-32005` with `data.supportedVersions`
- **AND** missing or malformed root state, an unoffered selected version, mismatched response ID or initialization timeout cannot establish gateway readiness

#### Scenario: Fresh connection after outage

- **WHEN** an agent reconnects after socket loss or gateway restart
- **THEN** fresh proof is required; matching retained state uses AHP `reconnect` with replay or snapshot recovery, while lost cache uses fresh initialization and discovery
- **AND** neither path restarts execution

### Requirement: Host detects a silent gateway

After successful initialization or reconnect, the Host SHALL require a valid root AHP ping within 30 seconds of the handshake or the last valid ping. Other traffic and WebSocket control frames SHALL NOT refresh this watchdog. Missing heartbeat SHALL remove readiness and trigger transient reconnection after socket cleanup.

#### Scenario: Gateway stops sending heartbeat

- **WHEN** a gateway that completed initialize or reconnect sends no valid root AHP ping, even while control frames or unrelated messages continue
- **THEN** the Host leaves ready state within 30 seconds and forcibly terminates the stale transport within another two seconds
- **AND** it retries with fresh proof and the applicable recovery handshake; a stale watchdog cannot affect the replacement

### Requirement: Bounded protocol processing

Peers SHALL accept ordered complete JSON-RPC objects in text messages only, with at most 1 MiB per message, 100 messages per second and 4 MiB queued outbound bytes per connection. Initialize or reconnect SHALL finish within five seconds. The gateway SHALL hold at most four pending requests per connection, reserving one slot for heartbeat; other requests SHALL time out within ten seconds. Compression SHALL be disabled.

#### Scenario: Invalid or excessive input

- **WHEN** a peer sends binary data, a batch, malformed JSON/envelope, oversized input or excessive message rate
- **THEN** the connection closes without readiness, unbounded buffering or a process crash

#### Scenario: Slow or incompatible peer

- **WHEN** initialize or reconnect stalls or the outbound byte limit is exceeded
- **THEN** the connection closes and pending work settles within its deadline
- **AND** unknown requests receive method-not-found errors while supported observation requests use standard results, optional notifications may be ignored within limits, and duplicate or late replies cannot satisfy another pending request

#### Scenario: Paced traffic in both directions

- **WHEN** either peer sends any RPC request or success/error reply, notification, action or cleanup/unsubscribe
- **THEN** one bounded outbound scheduler per connection paces ordinary traffic to at most 80 messages in any sliding second and all traffic to at most 90, with at least 10 ms between sends and no burst credit
- **AND** heartbeat requests/replies have reserved scheduling capacity, two queue entries and 4 KiB; the whole queue is bounded to 256 unsent messages and 4 MiB including socket-buffered bytes, while the receiver retains its 100 messages/second limit

#### Scenario: Ordered and current delayed sends

- **WHEN** outbound work waits for capacity or pacing
- **THEN** queue wait counts toward handshake and RPC deadlines, action sequence and causal message order are preserved, and no action is silently lost or coalesced
- **AND** generation, incarnation, interest and deadline are checked before sending; stale requests and obsolete cleanup are cancelled and settled, and an old unsubscribe cannot cancel newer interest
- **AND** unavoidable queue overflow invalidates freshness and closes under the existing protocol classification instead of silently dropping actions

#### Scenario: Maximum observation traffic

- **WHEN** cold discovery, fresh recovery including oversized combined snapshot fallback, or mass detach exercises 128 total root/session/chat subscriptions within byte limits, alongside actions and heartbeat
- **THEN** both peers remain connected without rate-limit closure or overload pause, with bounded counts/bytes, ordered actions and heartbeat within its existing deadlines
- **AND** concurrency limits alone cannot substitute for outbound pacing

#### Scenario: Closing invalidates scheduled traffic

- **WHEN** peer Close, replacement, revocation or shutdown ends the current transport
- **THEN** scheduled work and timers are invalidated immediately and cannot send on a closing or replacement socket; cleanup does not extend the two-second close or five-second shutdown bounds
- **AND** parent `c57dfbf` behavior is preserved: peer Close immediately leaves ready, closing time is excluded from the 60-second stable-ready backoff reset, and terminal classification and transient backoff remain unchanged
