# Spec Delta

## MODIFIED Requirements

### Requirement: Separate role-bound stores

Gateway, agent-host and telegram SHALL each own one real SQLite database in a distinct explicitly configured persistent local directory. Each entrypoint SHALL bind its role. Gateway storage SHALL contain metadata and the bounded registry; Agent Host storage SHALL contain metadata and local enrollment identity; Telegram SHALL retain only metadata. Browser code SHALL have no database access or dependency on the storage package.

#### Scenario: Initialize all roles

- **WHEN** each entrypoint initializes its own directory
- **THEN** each creates only its own `state.sqlite` and required SQLite sidecars, stores its bound role and supported schema version, and cannot open another role’s store
- **AND** only the gateway gains registry entities and Agent Host gains local identity state; no generic KV/SQL commands or browser storage access are introduced

### Requirement: New and existing store validation

Only explicit initialization SHALL create a missing store through exclusive creation. Existing files SHALL receive non-mutating WAL-aware validation of identity, role, the exact supported role-specific v1 or gateway/Agent Host v2 schema and integrity before any writable open. Corrupt, foreign, incompatible or ambiguous state SHALL fail closed without fallback, overwrite, journal changes or mutation of rejected originals and sidecars.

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
- **THEN** status inspects it without mutation, and the role's new operation upgrades it atomically to its v2 schema without losing its storage identity; interrupted upgrades recover to complete v1 or v2 state

### Requirement: Restart recovery

After abrupt process termination, a fresh validated open SHALL recover the last durable state atomically. A committed change SHALL survive without requiring its success acknowledgement to have been observed. Gateway product schema SHALL contain only metadata and supported registry tables; Agent Host SHALL contain only metadata and local enrollment identity, and Telegram SHALL remain metadata-only. Synthetic unrelated business rows and fault controls SHALL exist only in tests.

#### Scenario: Abrupt gateway termination

- **WHEN** an initialized configured gateway is killed abruptly after readiness and reopened
- **THEN** its product schema and identity validate and its committed storage metadata survives

#### Scenario: Transaction crash boundaries

- **WHEN** termination occurs before COMMIT, after successful COMMIT before ACK, or after observed ACK
- **THEN** reopen retains the prior committed baseline and respectively none, all, or all of the attempted change, never partial changes

#### Scenario: Registry transaction recovery

- **WHEN** a gateway crashes before or after a registry transaction commits
- **THEN** a validated reopen sees either the entire prior registry state or the entire committed change, with no reusable token after a committed assignment
