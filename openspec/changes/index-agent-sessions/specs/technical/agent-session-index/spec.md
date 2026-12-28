# Spec Delta

## Purpose

Maintain a bounded, rebuildable observation of agent-owned sessions, chats, active turns and pending input without acquiring execution ownership or destination authority.

## ADDED Requirements

### Requirement: Registered identity and observation freshness

The index SHALL scope every resource to the authenticated registration and current credential eligibility. It SHALL distinguish stale, recovering and current observations and track catalogue completeness separately from subscription freshness. It SHALL remain ephemeral; cached state SHALL NOT authorize destination access or execution.

#### Scenario: Identical resource names

- **WHEN** two enrolled agents advertise the same session and chat URIs or provider names
- **THEN** their state remains separate under verified registration IDs
- **AND** peer-supplied identity fields cannot select another registration or grant destination access

#### Scenario: Disconnect and revocation

- **WHEN** transport is lost
- **THEN** retained state becomes stale and cannot claim current activity, pending decisions or continuation eligibility
- **AND** disable, credential expiry or eligibility change discards recovery authority immediately; re-enable cannot revive old subscription handles

### Requirement: Complete bounded discovery

After every successful initialize or reconnect, the gateway SHALL fetch `listSessions` from its first page through absence of `nextCursor`. It SHALL validate standard summaries, keep cursors opaque and connection-local, and reconcile `root/sessionAdded`, `root/sessionSummaryChanged` and `root/sessionRemoved`. Root snapshots SHALL NOT substitute for the session catalogue.

#### Scenario: Interleaved pagination

- **WHEN** an add, mutable-field patch or removal arrives while pages are outstanding
- **THEN** the completed catalogue preserves those notifications in receive order over page data, including patches for entries first encountered on a later page
- **AND** omitted patch fields remain unchanged, identity fields cannot be patched, and a removal cannot be undone by a late page or subscription result

#### Scenario: Incomplete walk

- **WHEN** a page fails, a cursor repeats, discovery exceeds its limits or the connection is replaced
- **THEN** the walk remains incomplete and cannot delete unseen cached entries merely by absence
- **AND** retry starts with a new first page; old cursors and callbacks cannot enter the replacement walk

#### Scenario: Successful reconciliation

- **WHEN** all pages finish and the bounded notification overlay is applied
- **THEN** entries absent from both the completed catalogue and subsequent additions are removed with their dependent observations
- **AND** a later valid addition of a removed URI creates a new local resource incarnation instead of reviving old handles

### Requirement: Subscription ownership and removal

Ordinary subscriptions SHALL be deduplicated and generation-bound. A session subscription SHALL name a discovered session, and a chat subscription SHALL name a validated member of that session. Removal, missing recovery state, unsubscribe and replacement SHALL invalidate pending results and dependent handles before cleanup. URIs SHALL remain opaque identifiers, never fetch targets or filesystem paths.

#### Scenario: Observation demand

- **WHEN** session or compact chat status indicates activity or input needed, even with an idle default chat and idle session summary, or explicit internal observation interest exists
- **THEN** the gateway subscribes to the session and its relevant chats within capacity, retaining the root subscription
- **AND** validated active turns and pending input retain demand despite idle summaries; overlapping interests share one subscription, and final detach sends paced standard `unsubscribe` without cancelling work

#### Scenario: Missing or moved resource

- **WHEN** replay lists a resource in `missing`, a snapshot result omits a requested nonempty resource, a resource is removed, or a chat moves out of its validated parent
- **THEN** that observation and its dependent handles become unavailable and stale replies cannot restore them
- **AND** unrelated resources remain isolated; a session that remains discoverable can retain its summary without claiming a live subscription

### Requirement: Active chats and pending input

The gateway SHALL observe relevant non-default chats, derive active execution from validated `ChatState.activeTurn` and standard actions, and derive pending input from `SessionState.inputNeeded` and its set/remove actions. Session status SHALL be interpreted as flags and used for discovery interest, not as proof of a specific active turn or pending request.

#### Scenario: Active non-default chat

- **WHEN** the default chat is idle or absent but another chat is active or referenced by pending input
- **THEN** the gateway observes that originating chat and its partial response and terminal transitions
- **AND** insufficient compact chat metadata triggers fair bounded session and member-chat probes independently of session-level status; unknown activity is never treated as idle

#### Scenario: Cold and reconnect discovery with unknown activity

- **WHEN** cold initialization or reconnect discovers an idle default chat and an active non-default chat, with compact chat status either present or absent
- **THEN** automatic demand or bounded probes discover the originating active chat without explicit interest and retain its active and pending state
- **AND** probes rotate fairly across eligible sessions and chats within shared budgets; unchanged metadata, probe completion and detach cannot cause immediate re-probe loops

#### Scenario: Probe capacity and retained work

- **WHEN** unknown activity remains at subscription capacity or after the probe budget is spent
- **THEN** coverage remains explicitly incomplete; active and pending observations remain retained and are not evicted for probes
- **AND** capacity release and later refreshes fairly resume deferred probes without claiming unobserved chats are idle

#### Scenario: Pending request identities

- **WHEN** input-needed state contains a question, pre-execution approval, result confirmation, authentication request or delegated client execution
- **THEN** the projection preserves registration, session, originating chat, session request ID and the request, turn, tool-call and client IDs actually supplied by that variant
- **AND** it distinguishes the variants, invents no missing turn ID for a question, and marks unknown variants unavailable for remote action

#### Scenario: Request disappears during outage

- **WHEN** replay removes a request or a replacement session snapshot no longer contains it
- **THEN** it is no longer pending and cannot survive from the previous snapshot
- **AND** absence alone does not assert an approval choice, resolver identity or durable outcome; no answer or tool execution is dispatched

### Requirement: Recover only matching retained state

The gateway SHALL send standard `reconnect` only with a matching client ID, negotiated version, validated retained state, sequence and subscription set for that registration. It SHALL apply replay once in server order or atomically replace resumed resource state from validated snapshots. Missing cache SHALL require fresh initialization. Every recovery SHALL also rediscover the catalogue.

#### Scenario: Replay followed by live actions

- **WHEN** reconnect returns `type: replay`, `actions` and `missing` while live actions arrive
- **THEN** the gateway validates membership and sequence values, removes missing subscriptions and reduces replay before buffered live actions without duplicating text or terminal transitions
- **AND** sequence gaps caused by other unsubscribed channels are valid; rejected action echoes do not mutate projected state

#### Scenario: Snapshot boundary

- **WHEN** reconnect returns `type: snapshot` with resource snapshots at different `fromSeq` values
- **THEN** each validated snapshot replaces its resource, including cleared active turns and pending input, and only later actions for that resource are applied
- **AND** no high sequence from another resource causes an earlier necessary action to be skipped, and unsolicited or duplicate snapshots cannot install subscriptions

#### Scenario: Lost cache or rejected resume

- **WHEN** the gateway restarts, retained state expires or is evicted, or the peer rejects resume
- **THEN** it discards the resume tuple and uses one bounded fresh-initialization fallback on a fresh authenticated transport, then rediscovers and resubscribes
- **AND** malformed recovery cannot publish current state or cause an unbounded retry loop

### Requirement: Distinct operation eligibility

The projection SHALL distinguish history availability, active observation and continuation eligibility, including unknown and unavailable reasons. It SHALL use the offered protocol version, standard backend declarations and current resource state, and recompute after `root/agentsChanged` and relevant resource changes. Successful subscription SHALL NOT imply permission to continue or approve work.

#### Scenario: Capability absence and change

- **WHEN** optional opt-in capabilities are absent or a backend is changed or removed
- **THEN** absent opt-ins remain unsupported and affected eligibility is recomputed without using software names, versions or opaque metadata as feature flags
- **AND** standard defaults still apply, including omitted chat interactivity meaning full; no invented history or resume capability flag is required

#### Scenario: History without continuation

- **WHEN** a readable chat is read-only, hidden, stale, unavailable, awaiting authentication or belongs to a non-ready session
- **THEN** its history, observation and continuation results remain separate, with continuation unavailable where current evidence is insufficient
- **AND** this milestone exposes only internal results and performs no history pagination, turn start/resume, cancellation, confirmation or authentication dispatch

### Requirement: Working Host observation protocol

The Host SHALL serve standard discovery, ordinary subscribe/unsubscribe and snapshot reconnect from process-owned observation state independent of its socket. Empty production state SHALL return an empty session catalogue without fabricated backends. Nonempty locally supplied state SHALL support catalogue notifications and root/session/chat snapshots and actions through the same protocol path.

#### Scenario: Host reconnect and empty state

- **WHEN** an ordinary client initializes, lists sessions, subscribes, detaches and reconnects against the Host
- **THEN** requests receive correlated standard results, removed resources are not resumed, and snapshot fallback reflects current state and sequence boundaries
- **AND** an empty Host returns `items: []`, root state with `agents: []`, and standard errors for nonexistent resources

#### Scenario: Host-owned work continues

- **WHEN** a single Host-owned fixture job progresses, requests input and completes across WSS loss and gateway restart
- **THEN** the gateway recovers its non-default active chat and current pending state through the production Host observation path
- **AND** the independently observed job has exactly one start and one completion; reconnect and subscription never launch it

### Requirement: Bounded observation and validation

Untrusted messages SHALL be checked against the pinned AHP 0.3.0 types before use. Observation SHALL enforce per-registration and global count, byte and time limits. Exhaustion SHALL make affected coverage explicitly incomplete or unavailable, settle pending work and preserve unrelated identities. It SHALL NOT publish partial recovery as current or silently truncate active state.

#### Scenario: Finite budget

- **WHEN** catalogue, subscriptions, staging buffers or retained cache reach a documented bound
- **THEN** the gateway stops accepting further work for that budget, keeps heartbeat capacity, and exposes incomplete coverage without claiming unseen sessions were deleted
- **AND** local retries are rate-bounded, disconnected caches expire, and shutdown releases timers, listeners and requests within the transport deadline

#### Scenario: Maximum subscription lifecycle

- **WHEN** cold discovery, fresh recovery or mass detach exercises 128 total root/session/chat subscriptions with concurrent actions and heartbeat within byte limits
- **THEN** both directions obey the paced outbound contract in `technical/agent-tunnels`, remain connected without overload, and preserve action order and pending-state correctness
- **AND** excess demand reports incomplete coverage; superseded queued work cannot revive detached state or affect a replacement connection

#### Scenario: Invalid native state

- **WHEN** an independent peer sends malformed required fields, conflicting resource membership, excessive state or an unsupported state-changing action affecting the projection
- **THEN** the gateway rejects or invalidates the affected observation and performs bounded resynchronization or closes for protocol failure
- **AND** valid optional metadata is tolerated without becoming authority; no raw payload, transcript or pending-input content enters lifecycle logs
