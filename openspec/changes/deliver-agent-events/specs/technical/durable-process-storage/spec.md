# Spec Delta

## MODIFIED Requirements

### Requirement: Separate role-bound stores

Each process SHALL own a separate protected role-bound SQLite store with only its supported role data. Event state SHALL belong to gateway intake or Host production, with no browser database access.

#### Scenario: Initialize all roles

- **WHEN** each entrypoint initializes its own directory
- **THEN** each creates only its own `state.sqlite` and required SQLite sidecars, stores its bound role and supported schema version, and cannot open another role’s store
- **AND** only the gateway gains registry, channel policy and event inbox entities and Agent Host gains local identity and producer/outbox state; no generic KV/SQL commands or browser storage access are introduced

#### Scenario: Replay state remains gateway-only

- **WHEN** gateway, Agent Host and Telegram stores are inspected after signed request attempts
- **THEN** only the gateway store contains nonce rows; Agent Host has no nonce-admission table and retains its local identity and event state, while Telegram remains metadata-only

#### Scenario: Channel state remains gateway-only

- **WHEN** channel credentials, chats, topics or grants are committed
- **THEN** only the gateway store contains their verifiers and policy rows; channel operations do not add policy entities to Agent Host or Telegram

#### Scenario: Complete role data ownership

- **WHEN** a process initializes or opens its supported role store
- **THEN** Gateway, agent-host and telegram SHALL each own one real SQLite database in a distinct explicitly configured persistent local directory. Each entrypoint SHALL bind its role. Gateway storage SHALL contain metadata, the bounded registry, bounded agent-request replay state, bounded channel policy state and durable event inbox/dedup/receipt/pending state; Agent Host storage SHALL contain metadata, local enrollment identity and typed producer/outbox/retry/quarantine state; Telegram SHALL retain only metadata. Browser code SHALL have no database access or dependency on the storage package.

### Requirement: New and existing store validation

Only explicit initialization SHALL create a missing store through exclusive creation. Existing files SHALL receive non-mutating WAL-aware validation of identity, role, the exact supported role-specific v1, gateway/Agent Host v2, gateway/Agent Host v3, or gateway v4/v5 schema and integrity before any writable open. Corrupt, foreign, incompatible or ambiguous state SHALL fail closed without fallback, overwrite, journal changes or mutation of rejected originals and sidecars.

#### Scenario: Existing file is not a supported store

- **WHEN** init, status or configured startup encounters an empty file, foreign SQLite file, wrong role/unsupported version/schema, corrupt content or unsafe sidecar
- **THEN** it fails without changing original bytes, journal mode, sidecars or permissions

#### Scenario: Concurrent use

- **WHEN** initializers race on a missing file or a writer holds a conflicting lock
- **THEN** at most one initializer creates it; others validate or fail, and conflicting writes fail immediately as busy without hidden transaction retries, replacement or another location; an event scheduler may retry later through a newly validated operation

#### Scenario: Identity changes before writing

- **WHEN** file or storage identity differs between preflight and write acquisition
- **THEN** the operation fails before durable updates; identity is revalidated on the original under the write lock

#### Scenario: Existing valid initialization

- **WHEN** init targets a supported store of the same role
- **THEN** it validates writable use and succeeds idempotently without resetting identity or schema

#### Scenario: Existing gateway or Agent Host v1 store

- **WHEN** a valid gateway or Agent Host v1 metadata-only store is inspected or opened for enrollment/registry use
- **THEN** status inspects it without mutation, and the role's enrollment/registry operation preserves its storage identity while upgrading Agent Host to v2 or initializing gateway registry/replay state; configured agent serving completes through v5 in the same migration transaction, and interruption leaves either v1 or the complete selected target

#### Scenario: Existing gateway registry v2 store

- **WHEN** a valid gateway v2 registry store is inspected or opened for signed-request authentication
- **THEN** status inspects without mutation, and standalone replay migration without configured agent ingress upgrades it atomically to gateway v3 without losing issuer, links, agents, disabled flags, storage identity or committed registry state; configured agent serving completes through v5 atomically before listen, and interrupted upgrade recovers to complete v2 or the complete selected target

#### Scenario: Foreign replay schema

- **WHEN** an existing store has a malformed nonce table, unsupported version, wrong role or invalid replay rows
- **THEN** preflight rejects it without mutating original database or sidecars

#### Scenario: Existing gateway v3 store

- **WHEN** a valid gateway v3 store is inspected or opened for configured channel access
- **THEN** status inspects without mutation and configured channel-only use without agent ingress atomically upgrades it to gateway v4, preserving issuer, links, agents, disabled flags, replay nonces, storage identity and prior limits; configured agent serving instead completes through v5, and interruption leaves complete v3 or the complete selected target

#### Scenario: Gateway v4 validation

- **WHEN** a gateway v4 store has malformed channel tables, invalid token verifiers, grants, topic parents or version headers
- **THEN** preflight rejects it without mutating original state or sidecars

#### Scenario: Event role migrations

- **WHEN** configured agent ingress opens a valid gateway v1–v4 store or an event mutation opens an enrolled Agent Host v2 store
- **THEN** gateway upgrades through registry, replay and channel schemas to v5 and Host upgrades to v3 atomically, preserving storage identity and every prior row; interruption leaves the complete original or complete target schema
- **AND** gateway v5 contains event bytes/digest/receipt/order/pending state; Host v3 contains minimal capture facts (revision, event identity, typed correlation and digest), outbox, capture identity records, retry/pause/quarantine and sender fencing state; Telegram stays v1
- **AND** Host v1 must enroll before event use, connect retains its existing v2 behavior, and status/help never migrate

#### Scenario: Invalid event storage

- **WHEN** event-role tables, bytes/digests, receipts, identity bindings, sequences, facts, retry times or fencing state fail exact validation
- **THEN** non-mutating preflight rejects the database and sidecars without repair or fallback; wrong roles and unsupported future versions remain rejected

#### Scenario: Prior operations on new role versions

- **WHEN** enrollment identity, signing, registry, nonce admission or channel policy operations access Host v3 or gateway v5
- **THEN** they retain their prior semantics and limits without rejecting the supported new role or granting another role's operations

### Requirement: Gateway storage lifecycle

A gateway configured with `--state-dir <absolute-directory>` SHALL open and validate its initialized writable store before listening, including required replay/channel migrations and gateway v5 event migration before configured agent serving. It SHALL close storage on startup/listen failure, shutdown, SIGINT and SIGTERM; cleanup failure SHALL not report clean success. Unconfigured gateway serving SHALL remain diskless with the existing probe contract.

#### Scenario: Invalid configured startup

- **WHEN** configured storage is missing, busy, invalid or unwritable
- **THEN** the gateway exits nonzero without listening and closes any acquired storage resources

#### Scenario: Listener and shutdown cleanup

- **WHEN** listening fails after storage opens or a running gateway receives SIGINT or SIGTERM
- **THEN** storage is closed; normal shutdown stops listener acceptance first, and a fresh process can reopen the valid store

#### Scenario: Replay migration before listener readiness

- **WHEN** configured startup opens a gateway v2 registry store
- **THEN** it validates and commits replay/channel/event schemas together as v5 in one transaction before accepting signed requests; failure leaves the original v2 or complete v5 and prevents listen

#### Scenario: Channel migration before listener readiness

- **WHEN** configured channel serving without agent ingress opens a valid gateway v3 store
- **THEN** it durably completes the v4 migration before accepting adapter checks; with agent ingress configured, the same startup instead commits complete v5 atomically. Both paths preserve channel policy and failure prevents listen

#### Scenario: Event migration before listener readiness

- **WHEN** startup enables the configured agent origin on older gateway storage
- **THEN** it commits the complete v5 schema before listen; missing capacity, invalid prior data or migration failure cannot expose event readiness or diskless fallback
- **AND** channel tables are initialized without enabling channel routes; channel-only setup may remain v4 until agent ingress is configured

### Requirement: Restart recovery

Validated reopen after abrupt termination SHALL recover the last durable state atomically, including commits without observed ACK. Product event state SHALL remain role-bound and fault controls SHALL remain test-only.

#### Scenario: Abrupt gateway termination

- **WHEN** an initialized configured gateway is killed abruptly after readiness and reopened
- **THEN** its product schema and identity validate and its committed storage metadata survives

#### Scenario: Transaction crash boundaries

- **WHEN** termination occurs before COMMIT, after successful COMMIT before ACK, or after observed ACK
- **THEN** reopen retains the prior committed baseline and respectively none, all, or all of the attempted change, never partial changes

#### Scenario: Registry transaction recovery

- **WHEN** a gateway crashes before or after a registry transaction commits
- **THEN** a validated reopen sees either the entire prior registry state or the entire committed change, with no reusable token after a committed assignment

#### Scenario: Nonce admission recovery

- **WHEN** a signed nonce admission commits before acknowledgement or the gateway restarts
- **THEN** validated reopen retains the admitted nonce and current agent disabled state, and replay cannot be admitted again during its validity window

#### Scenario: Channel transaction recovery

- **WHEN** a gateway restarts after a channel, credential, grant or topic transaction
- **THEN** it sees the whole prior state or whole committed change, and no committed revocation or rotation is undone by an absent acknowledgement

#### Scenario: Event transaction recovery

- **WHEN** Host capture or gateway acceptance crashes before commit, after commit before ACK or after observed ACK
- **THEN** reopen sees neither side of the attempted atomic change or all its fact/outbox or event/receipt/pending rows according to the commit boundary, never a partial change
- **AND** independently committed nonces remain spent, a lost receipt recovers from immutable event identity, and old sender fences cannot complete a recovered attempt

#### Scenario: New-schema recovery with older binaries

- **WHEN** an older binary encounters gateway v5 or Host v3
- **THEN** it fails closed; recovery preserves coherent database and sidecars for compatible code, never down-migrates, resets identity or restores a backup that discards acknowledged events or replay state

#### Scenario: Complete restart and product-schema guarantees

- **WHEN** a process reopens state after abrupt termination
- **THEN** After abrupt termination, validated reopen SHALL recover the last durable state atomically, including committed changes without observed acknowledgement. Gateway product schema SHALL contain metadata, registry, bounded nonce rows, bounded channel policy rows and event inbox/dedup/receipt/pending state; Agent Host SHALL contain metadata, local enrollment identity and typed producer/outbox/retry/quarantine state, and Telegram SHALL remain metadata-only. Unrelated business rows and fault controls SHALL exist only in tests.

### Requirement: Usable inspection and recovery documentation

Public documentation SHALL be verified against implemented local commands and explain separate protected directories, init/status, configured startup, commit uncertainty, inspection and recovery. It SHALL distinguish enforced file protections from assumptions about filesystem flush durability and coherent backups.

#### Scenario: Recover after a storage failure

- **WHEN** a reader follows the documented synthetic local recovery example
- **THEN** they stop users of the store, retain database and sidecars together, correct the fault and reopen for reconciliation without deleting WAL or overwriting incompatible state
- **AND** documentation makes clear that corruption requires a known-good coherent backup or separate recovery work and that missing ACK does not prove absence

#### Scenario: Inspect and recover event pressure

- **WHEN** an operator follows event status and same-registration recovery instructions
- **THEN** with serving stopped and originals quiescent, byte-bounded resumable offline inspection reports queue depth, oldest age, retry/pause/quarantine and logical/WAL/free-space capacity without content disclosure, original-state writes or migration
- **AND** guides distinguish local capture, gateway receipt and later delivery, explain finite retention, and verify recovery without deleting pending events or dedup history

## ADDED Requirements

### Requirement: Event capacity reserve

Event growth SHALL preserve the existing 8 MiB database cap and leave a 2 MiB logical reserve. It SHALL follow the row, payload, fact, filesystem and WAL bounds in `technical/agent-event-delivery`. Verified duplicates SHALL be checked before new-event capacity admission. Pending/quarantined events and gateway dedup SHALL not expire or be evicted.

#### Scenario: Capacity and terminal progress

- **WHEN** event growth reaches 6 MiB committed pages or another event bound
- **THEN** new capture/acceptance stops without success, while duplicate receipts and acknowledgement/quarantine metadata continue when durable storage permits
- **AND** FULL/EIO/sync/commit failure withholds ACK, retires the handle and requires validated reopen and reconciliation; no write transaction spans network; Host operations close handles before waits, signing reopens or network, preserving `/proc/locks` quiescence and validated reopen

#### Scenario: Inspection resources and WAL recovery

- **WHEN** status or a Host operation validates originals under event pressure
- **THEN** existing quiescence checks and free space of four times filesystem-block-rounded database-plus-WAL copy size plus 64 MiB remain mandatory in addition to event thresholds; busy or insufficient scratch fails safely unavailable without claiming queue contents or bypassing validation
- **AND** logical fullness alone permits quiescent inspection with adequate scratch; gateway status requires stopped serving, while Host contention defers to another short validated operation
- **AND** checkpoint maintenance remains possible when growth is blocked; after pinned readers release, safe restart/truncate checkpoint and physical WAL+SHM remeasurement remove retained high-water pressure without deleting sidecars or weakening validation
