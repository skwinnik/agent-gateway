# Design

## Context

See [proposal.md](proposal.md#why). The gateway directly starts its HTTP server; agent-host and telegram delegate to the shared diagnostic. `tests/source-fixture.mjs` copies actual sources and shared exports, while bundle testing currently excludes the gateway. `scripts/package.sh` strictly derives packed metadata for one workspace dependency. Preserve both existing technical specifications; lasting storage constraints belong in [the new delta](specs/technical/durable-process-storage/spec.md).

## Goals / Non-Goals

**Goals:** One small private Node-only storage primitive, observable local lifecycle commands for each role, and real-file evidence that atomicity and commit-before-ACK survive restart and failures.

**Non-Goals:** Application data models, protocol acknowledgements, migration machinery, generic storage commands, custom databases, ORM/SDK dependencies, browser access, and later ledger features. ACK in tests means an independently observed success message, not a new product protocol.

## Decisions

### SQLite and a narrow synchronous API

Use Node 24 `DatabaseSync` from `node:sqlite`. Export `openStore({ role, stateDir, create })`, `store.transaction(callback)` and idempotent `store.close()` from private `@agent-gateway/process-storage`; provide a separate local command helper. Keep SQLite statements within the synchronous callback and scope their handle to its lifetime. Reject nested transactions, asynchronous callbacks and returned thenables; escaped handles cannot be used after the callback. No external calls belong in a transaction. Load storage only for storage commands or configured serving so diagnostic startup and timeout behavior remain unchanged.

Plain files would require our own multi-file atomicity, flush ordering and crash recovery protocol. SQLite already provides these mechanisms, inspection and rollback. A generic ORM, KV abstraction or SQL CLI would enlarge this foundation without serving ledger 03.

### Explicit directories and immutable identity

All roles use fixed `state.sqlite` inside different explicitly supplied absolute persistent local directories. The entrypoint supplies the role constant; no CLI role override exists. Accept only canonical paths: reject blank/relative paths, `:memory:`, URI forms, temporary pseudo-locations, dot traversal, symlink components, nonregular files, hardlinks and aliases to another role. Existing directories must be owned by the effective user with mode 0700, files and existing WAL/SHM sidecars with mode 0600; reject unsafe ownership or permissions instead of repairing unknown objects. Creation uses restrictive permissions from the outset, exclusive file creation and safe parent directories that untrusted users cannot rename. Test-only disposable locations obey the same file rules; their explicit test scope is not a production persistence promise.

Product schema is one storage metadata record with a fixed application identifier, schema version 1, role and a storage-only write generation; use SQLite header identifiers as additional checks. No fake entities or migration ledger. Verify the exact supported metadata schema, identity, integrity and journal mode before accepting an existing store. Unknown extra product tables, wrong versions, foreign or empty existing files are incompatible, never implicitly initialized.

Distinguish a missing file exclusively created by this invocation from any preexisting file. Only `storage init` creates; configured serving requires prior initialization. An interrupted init leaves a recognizable failure requiring operator inspection, never an invitation to overwrite it. Two concurrent initializers race on exclusive creation: at most one creates, the other validates or fails without replacement. Existing valid init is idempotent.

Prefer SQLite read-only preflight with WAL-aware schema, identity and integrity validation before any writable open. Never change a foreign or incompatible original, its journal mode, durable content or sidecars. Do not use immutable mode to ignore live WAL. Where read-only SQLite access would create or change original sidecars, use only a bounded private disposable inspection of this tiny metadata store with all users stopped; copy the database and required WAL, rebuilding SHM only in the disposable directory. If quiescence or a coherent view cannot be established, fail closed. No custom snapshot protocol and no recovery decisions based on copies of mutable live files.

Recheck original file identity and directory protections immediately before writable open, then revalidate storage identity/schema under `BEGIN IMMEDIATE` before durable updates. Use supported Node SQLite options and filesystem checks; do not assume a SQLite no-create writer flag exists in Node. Cooperative writers never change role/schema. Protected directories exclude hostile same-user replacement; disappearance, replacement or ambiguity fails closed. Acquire locks on the original with zero busy timeout: conflicting writes must fail closed, without retry or fallback. A status inspection, especially of a disposable copy, cannot establish whether the original has conflicting writer locks.

Only new databases transition to WAL; existing stores must already report WAL. Set and read back `synchronous=FULL` as integer 2 on every writer, and read back `journal_mode=wal` before writes. Enable foreign keys. Writable-open validation increments the storage-only generation in a short committed transaction, preserving identity/schema and changing no business state. This must cause an actual durable WAL write; a no-op UPDATE is insufficient. Failure prevents readiness. Flush newly created file/directory entries before reporting successful init. SQLite owns WAL/SHM lifecycle; maintain their protections across restart/checkpoint, never delete live sidecars.

### Local commands and process lifecycle

For each of `gateway`, `agent-host` and `telegram`, the planned root-invoked commands are:

```sh
pnpm --filter '@agent-gateway/<role>...' run build
pnpm --filter '@agent-gateway/<role>' run start storage init --state-dir /absolute/persistent/<role>
pnpm --filter '@agent-gateway/<role>' run start storage status --state-dir /absolute/persistent/<role>
```

Substitute one literal role and a different protected persistent directory per role. Init prints success only after durable metadata commit and clean close. Status prints bounded storage metadata (role, schema, WAL and validation state), never application data. Missing status returns a clear `missing` result and nonzero exit without creating the directory, database or sidecars; invalid status or a lock error encountered on the original fails similarly. Status uses the non-mutating inspection path; it proves neither future writer durability nor absence of writer contention. Duplicate/unknown options and malformed paths fail before storage or network activity.

`gateway --state-dir <absolute-directory>` opens and validates the initialized writable store before binding port 8080. No arguments retain the existing diskless gateway. `--help` is offline. Close storage on listen failure, startup failure after open, normal shutdown, SIGINT and SIGTERM; terminate listener acceptance before closing the store. A close failure is reported as failure, not clean success. Agent-host/telegram defaults, help and `check --gateway <origin>` remain storage-free; only explicit check issues the two exact probes. No enrollment, agent execution or polling is introduced.

### Commit, failure and recovery

Use `BEGIN IMMEDIATE`, run a short synchronous callback, then `COMMIT`; release its return value only after COMMIT succeeds. Catch callback and COMMIT errors and attempt rollback if a transaction remains active. A deferred foreign-key COMMIT failure must not leak its still-open transaction. On write/sync errors or failed rollback, withhold success, retire the handle even if rollback appears successful, and require a fresh validated open. Preserve the original failure category if cleanup also fails.

An error can leave the commit outcome uncertain. Reopen, let SQLite recover, then reconcile using durable state; never infer absence from an error or missing ACK. This change has only metadata to reconcile. Test fixtures use synthetic operation identifiers solely to prove this rule, without adding product deduplication or an outbox.

Operators inspect with each role-bound status command. For failure recovery, stop all users of that directory, retain a coherent database and any WAL/SHM together in a protected copy after quiescence, correct capacity/permissions or storage faults, then reopen through init/status and restart the configured process. Do not delete WAL, reinitialize a corrupt file, downgrade a schema or overwrite another role. Corruption/incompatibility requires a known-good coherent backup or explicit separate recovery work; this change adds no repair command. An uncertain result requires inspection after reopening before any retry.

### Evidence and integration

The 19 named tasks own local acceptance evidence, including compatibility with `technical/application-boundaries` and `technical/gateway-image-delivery`. Write failing `vite-plus/test` cases before implementation. Keep default `pnpm test` source-based and runnable without dist; wire workspace manifests, lockfile and single-file bundling before verifying built command examples. A distinct mandatory post-build `pnpm test:storage-bundles` command fails if any required output is missing.

Keep two separate crash proofs: an actual configured gateway with the exact product schema receives SIGKILL after readiness and passes product validation on reopen; synthetic multi-row workers prove atomicity at three commit/ACK boundaries using an independent fixture reader. The parent records ACK separately. Use explicit IPC gates; a synchronous pipe barrier permits precommit killing without async transaction work.

Exercise actual capacity exhaustion and deferred foreign-key COMMIT failure. Compile a test-only Linux WAL interposer with local `cc`, restricted to the disposable child WAL inode/path and armed after setup. Inject write EIO and sync EIO separately; report matched syscall hits on an independent pipe and require fault-free controls. No strace or product hooks. Missing hits, unavailable fault support or skipped crash/error cases fail acceptance.

Bundle both private packages into each Node app using `vp pack`, retaining builtin `node:sqlite`. Keep actual-package negative fixtures and isolated acceptance in tasks, rather than adding delivery requirements to the storage spec. Run documentation examples only after their prerequisite builds.

## Risks / Trade-offs

- Synchronous work blocks the event loop → keep transactions bounded and free of external work; no long operations in callbacks.
- Filesystem and hardware may ignore flushes or lose the disk → require persistent local storage that honors flushes; file checks cannot prove this, SIGKILL is not power-cut testing, and one copy cannot survive disk loss.
- WAL-aware read-only access may need sidecar changes → use bounded disposable inspection only of quiescent state when necessary; otherwise fail closed. Revalidate the original before writes.
- Linux fault injection depends on actual syscall interception → require observed hits and successful fault-free controls; unsupported execution blocks that evidence instead of passing via a mock or skip.

## Migration Plan

No existing database or application data needs migration. Implement and verify the opt-in commands locally, then update public docs using `write-public-docs` against tested commands. Existing diskless usage remains valid. To roll back opt-in use, stop the process and retain its state directory unchanged; older code must not open or reinterpret newer stores. After all local acceptance, mark only ledger line 5 complete.
