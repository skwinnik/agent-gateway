# Proposal

## Why

Ledger item 03 needs a durable per-process storage foundation before later stateful features can safely acknowledge writes. The current gateway and diagnostic entrypoints have no persistent store; SQLite provides atomic changes and restart recovery without inventing a file transaction protocol.

## What Changes

- Add a small private `packages/process-storage` package around Node 24 `node:sqlite`: open, short synchronous transaction, close, and fail-closed validation of role, schema, ownership and writable storage.
- Give gateway, agent-host and telegram separate explicitly configured protected persistent local directories, each containing one database plus SQLite sidecars. Bind the role in each entrypoint.
- Add local `storage init --state-dir <absolute-directory>` and non-creating `storage status --state-dir <absolute-directory>` commands to all three. A configured gateway opens its store before listening and closes it on shutdown or failure; the unconfigured probe gateway stays diskless.
- Require verified WAL and `synchronous=FULL`, commit-before-result semantics, rollback including COMMIT failure, and retirement/reconciliation after uncertain write or sync outcomes.
- Prove behavior with disposable real files, gated process kills, actual SQLite capacity and COMMIT failures, and isolated Linux WAL write/sync faults. Retain source-first tests, isolated bundles, diagnostics, dependency boundaries and strict actual-package validation.
- Update public command and recovery documentation during implementation using `write-public-docs`; complete only ledger line 5 after local acceptance.

## Capabilities

### New Capabilities

- `technical/durable-process-storage`: Per-process local SQLite ownership, lifecycle, atomic commits, recovery, offline storage commands.

### Modified Capabilities

None. All requirements of `technical/application-boundaries` and `technical/gateway-image-delivery` remain intact.

## Impact

Planned changes touch the three Node entrypoints and build manifests, the new private package, source fixtures and storage/compatibility tests, `scripts/package.sh`, package negative fixtures, and relevant `public-docs/` pages. Use the existing Node 24 runtime, with no runtime ORM, SDK or custom database dependency and no browser database access.

Product schema contains storage metadata only. Synthetic multi-row entities and fault controls exist only in tests. Enrollment, outboxes, providers, polling, business records, generic KV/SQL commands and later ledger subsystems are excluded. All acceptance is local before merge. Filesystem durability assumes persistent local storage that honors flushes; process-kill tests do not establish power-cut or disk-loss guarantees.
