# technical/durable-process-storage Specification

## Purpose

Provide isolated durable local storage for each Node process, with atomic synchronous changes, commit-before-success behavior and verifiable restart recovery.

## Requirements

### Requirement: Separate role-bound stores

Gateway, agent-host and telegram SHALL each own one real SQLite database in a distinct explicitly configured persistent local directory. Each entrypoint SHALL bind its role. Gateway storage SHALL contain metadata, the bounded registry, bounded agent-request replay state and bounded channel policy state; Agent Host storage SHALL contain metadata and local enrollment identity; Telegram SHALL retain only metadata. Browser code SHALL have no database access or dependency on the storage package.

#### Scenario: Initialize all roles

- **WHEN** each entrypoint initializes its own directory
- **THEN** each creates only its own `state.sqlite` and required SQLite sidecars, stores its bound role and supported schema version, and cannot open another role’s store
- **AND** only the gateway gains registry and channel policy entities and Agent Host gains local identity state; no generic KV/SQL commands or browser storage access are introduced

#### Scenario: Replay state remains gateway-only

- **WHEN** gateway, Agent Host and Telegram stores are inspected after signed request attempts
- **THEN** only the gateway store contains nonce rows; Agent Host retains only its local enrollment identity and Telegram remains metadata-only

#### Scenario: Channel state remains gateway-only

- **WHEN** channel credentials, chats, topics or grants are committed
- **THEN** only the gateway store contains their verifiers and policy rows; Agent Host and Telegram role schemas do not change

### Requirement: Protected explicit locations

Storage SHALL reject empty, relative, memory, URI and temporary pseudo-locations, unsafe aliases and unprotected paths. State directories SHALL be owned by the effective user with mode 0700; database and sidecars SHALL be regular owned files with mode 0600. Creation SHALL protect files from first exposure, and existing unsafe objects SHALL be rejected without repair.

#### Scenario: Unsafe or aliased location

- **WHEN** a location has traversal, symlink components, hardlinks, wrong ownership, unsafe permissions, nonregular files or unsafe parent replacement access
- **THEN** the operation fails before mutating that state or any aliased target

#### Scenario: Protected sidecars after restart

- **WHEN** a valid store creates or recreates WAL/SHM during writing and recovery
- **THEN** its database and sidecars retain the required ownership and protections

### Requirement: New and existing store validation

Only explicit initialization SHALL create a missing store through exclusive creation. Existing files SHALL receive non-mutating WAL-aware validation of identity, role, the exact supported role-specific v1, gateway/Agent Host v2 or gateway v3 or v4 schema and integrity before any writable open. Corrupt, foreign, incompatible or ambiguous state SHALL fail closed without fallback, overwrite, journal changes or mutation of rejected originals and sidecars.

#### Scenario: Existing file is not a supported store

- **WHEN** init, status or configured startup encounters an empty file, foreign SQLite file, wrong role/unsupported version/schema, corrupt content or unsafe sidecar
- **THEN** it fails without changing original bytes, journal mode, sidecars or permissions

#### Scenario: Concurrent use

- **WHEN** initializers race on a missing file or a writer holds a conflicting lock
- **THEN** at most one initializer creates it; others validate or fail, and conflicting writes fail as busy without retrying, replacing state or choosing another location

#### Scenario: Identity changes before writing

- **WHEN** file or storage identity differs between preflight and write acquisition
- **THEN** the operation fails before durable updates; identity is revalidated on the original under the write lock

#### Scenario: Existing valid initialization

- **WHEN** init targets a supported store of the same role
- **THEN** it validates writable use and succeeds idempotently without resetting identity or schema

#### Scenario: Existing gateway or Agent Host v1 store

- **WHEN** a valid gateway or Agent Host v1 metadata-only store is inspected or opened for the new capability
- **THEN** status inspects it without mutation, and the role's new operation preserves its storage identity while upgrading Agent Host to v2 or initializing the gateway registry through v2 to v3 in one transaction; interruption leaves either v1 or the complete target schema

#### Scenario: Existing gateway registry v2 store

- **WHEN** a valid gateway v2 registry store is inspected or opened for signed-request authentication
- **THEN** status inspects without mutation, and the first configured writable use upgrades it atomically to gateway v3 without losing issuer, links, agents, disabled flags, storage identity or committed registry state; interrupted upgrade recovers to complete v2 or v3

#### Scenario: Foreign replay schema

- **WHEN** an existing store has a malformed nonce table, unsupported version, wrong role or invalid replay rows
- **THEN** preflight rejects it without mutating original database or sidecars

#### Scenario: Existing gateway v3 store

- **WHEN** a valid gateway v3 store is inspected or opened for configured channel access
- **THEN** status inspects without mutation and the first configured writable use atomically upgrades it to gateway v4, preserving issuer, links, agents, disabled flags, replay nonces, storage identity and prior limits; interruption leaves complete v3 or v4

#### Scenario: Gateway v4 validation

- **WHEN** a gateway v4 store has malformed channel tables, invalid token verifiers, grants, topic parents or version headers
- **THEN** preflight rejects it without mutating original state or sidecars

### Requirement: Verified writer durability

Every writer SHALL verify WAL and set and verify `synchronous=FULL` as value 2 before durable work. Writable-open validation SHALL commit an actual WAL write that preserves identity and changes only storage metadata. Successful initialization SHALL include durable creation of file and directory entries. Durability SHALL be conditional on persistent local storage that honors flushes, not a guarantee against disk loss.

#### Scenario: Writer settings or storage fail

- **WHEN** WAL/FULL verification or writable validation fails, including on a later reopened connection
- **THEN** no writable handle, initialization success or configured listener readiness is exposed

### Requirement: Atomic synchronous transactions

Transactions SHALL be short, synchronous and atomic, with no asynchronous work or external calls. Nested transactions, async callbacks, returned thenables and use of expired transaction handles SHALL be rejected. Callback and COMMIT failures SHALL trigger rollback when still active; no transaction result SHALL escape before successful COMMIT.

#### Scenario: Callback or deferred constraint fails

- **WHEN** a synthetic multi-row callback throws or a deferred foreign-key constraint fails specifically at COMMIT
- **THEN** no success result escapes, rollback removes all its rows, the earlier committed baseline survives and no transaction remains leaked

### Requirement: Failure retirement and uncertain outcomes

Write or sync failure SHALL withhold success/ACK and retire the affected connection. Failed rollback SHALL also retire it. A fresh validated reopen and reconciliation against durable state SHALL precede further use. An error or absent ACK SHALL NOT be interpreted as evidence that the transaction is absent.

#### Scenario: Real capacity or I/O failure

- **WHEN** a disposable store encounters actual `SQLITE_FULL`, WAL write EIO or WAL sync EIO
- **THEN** no ACK is observed, further use of that handle fails, and fault-free reopen preserves the prior baseline with either all or none of the attempted change, never partial rows
- **AND** reconciliation checks persisted state rather than presuming rollback succeeded

### Requirement: Offline local storage commands

All three entrypoints SHALL accept `storage init --state-dir <absolute-directory>` and `storage status --state-dir <absolute-directory>` without credentials or network. Init SHALL report success only after durable metadata commit and clean close. Status SHALL inspect without mutating original state, return bounded storage metadata, and report missing or invalid state nonzero without creating state.

#### Scenario: Status on missing state

- **WHEN** status targets a missing directory or database
- **THEN** it reports missing, exits nonzero and leaves directory, database and sidecars absent

#### Scenario: Local command validation

- **WHEN** storage arguments are missing, duplicated, unknown or invalid
- **THEN** the entrypoint exits nonzero before storage or network activity

#### Scenario: Valid local inspection

- **WHEN** status inspects a supported store
- **THEN** it reports role, schema, WAL and validation state without application data or original-state writes and does not claim to prove future writable durability or absence of conflicting writer locks

### Requirement: Gateway storage lifecycle

A gateway configured with `--state-dir <absolute-directory>` SHALL open and validate its initialized writable store before listening, including required gateway v2-to-v3 and v3-to-v4 migrations before configured channel serving. It SHALL close storage on startup/listen failure, shutdown, SIGINT and SIGTERM; cleanup failure SHALL not report clean success. Unconfigured gateway serving SHALL remain diskless with the existing probe contract.

#### Scenario: Invalid configured startup

- **WHEN** configured storage is missing, busy, invalid or unwritable
- **THEN** the gateway exits nonzero without listening and closes any acquired storage resources

#### Scenario: Listener and shutdown cleanup

- **WHEN** listening fails after storage opens or a running gateway receives SIGINT or SIGTERM
- **THEN** storage is closed; normal shutdown stops listener acceptance first, and a fresh process can reopen the valid store

#### Scenario: Replay migration before listener readiness

- **WHEN** configured startup opens a gateway v2 registry store
- **THEN** it validates and durably completes the v3 migration before accepting signed requests; migration or writer failure prevents listen

#### Scenario: Channel migration before listener readiness

- **WHEN** configured channel serving opens a valid gateway v3 store
- **THEN** it durably completes the v4 migration before accepting adapter checks; failure prevents listen

### Requirement: Storage-free compatibility

Existing contracts in `technical/application-boundaries` and `technical/gateway-image-delivery` SHALL remain intact. Help and default diagnostics SHALL remain storage-free. Storage SHALL use a private Node-only shared package without application imports or runtime ORM/SDK dependencies.

#### Scenario: Existing invocation without storage configuration

- **WHEN** an existing gateway or diagnostic invocation omits storage configuration
- **THEN** it retains its existing behavior without accessing a state directory

### Requirement: Restart recovery

After abrupt termination, validated reopen SHALL recover the last durable state atomically, including committed changes without observed acknowledgement. Gateway product schema SHALL contain only metadata, registry, bounded nonce rows and bounded channel policy rows; Agent Host SHALL contain only metadata and local enrollment identity, and Telegram SHALL remain metadata-only. Unrelated business rows and fault controls SHALL exist only in tests.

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

### Requirement: Usable inspection and recovery documentation

Public documentation SHALL be verified against implemented local commands and explain separate protected directories, init/status, configured startup, commit uncertainty, inspection and recovery. It SHALL distinguish enforced file protections from assumptions about filesystem flush durability and coherent backups.

#### Scenario: Recover after a storage failure

- **WHEN** a reader follows the documented synthetic local recovery example
- **THEN** they stop users of the store, retain database and sidecars together, correct the fault and reopen for reconciliation without deleting WAL or overwriting incompatible state
- **AND** documentation makes clear that corruption requires a known-good coherent backup or separate recovery work and that missing ACK does not prove absence
