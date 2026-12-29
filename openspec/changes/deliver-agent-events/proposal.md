# Proposal

## Why

Ledger item 10 needs significant events to survive disconnects and restarts: AHP observation can recover current state but cannot recover an alert raised and cleared while offline. Durable ordered HTTPS transfer lets the agent hand responsibility to the gateway with a receipt, independently of session observation.

## What Changes

- Define a closed version-1 event union for session creation, turn boundaries, final replies, notifications, alerts and request changes, with exact AHP correlation and no content-derived identity or destination authority.
- Add atomic Host capture-owned minimal transition facts and immutable outbox enqueue, usable through explicit local capture, sender and inspection commands. Fence concurrent senders, preserve per-agent order and resume from durable state without AHP.
- Accept only exact authenticated `POST /api/agent/events` on the configured origin; preserve the entire-body 65,536-byte limit and existing proof, TLS, proxy and enrollment boundaries.
- Commit event bytes, digest, acceptance order, original receipt and pending processing state atomically. Deduplicate authenticated agent/event identity before capacity admission and preserve receipts through uncertain responses and later processing states.
- Classify temporary authentication/storage/replay-capacity failures as retryable; retain credential pauses and durably quarantine only trustworthy matched permanent application rejections.
- Add gateway v5 and Agent Host v3 role migrations, bounded storage reserves, local status and recovery, preserving WAL/FULL and all existing role data. These are forward migrations; older binaries cannot open the new schemas.
- Replace unsupported-event/501 expectations across authentication, registry and actual-package contracts. Schedule public documentation updates and isolated synthetic pre-merge verification.

## Capabilities

### New Capabilities

- `business/agent-event-delivery`: Reliable transfer of significant agent events, visible backlog and rejection, and receipt-based responsibility transfer.
- `technical/agent-event-delivery`: V1 schema, atomic producer/outbox, ordered HTTPS sender, durable ingress, deduplication, bounded failure handling and inspection.

### Modified Capabilities

- `business/agent-request-authentication`: Authentication alone does not acknowledge events; durable acceptance can issue receipts.
- `business/agent-registry`: Disable pauses delivery without losing saved events; recovery preserves identity.
- `technical/agent-request-authentication`: Supported event admission and distinct retryable verification/replay/storage failures with retained bounds.
- `technical/agent-registry-enrollment`: Signed event eligibility and final disable/expiry checks without changing enrollment.
- `technical/agent-proxy-headers`: Actual HTTPS attempts and retries obey origin, secrecy and final generated-header limits.
- `technical/durable-process-storage`: Gateway v5 inbox and Host v3 producer/outbox roles, migration, reserves, inspection and recovery.
- `technical/channel-registration`: Permit existing channel checks on gateway v5 without changing channel policy or routes.
- `technical/application-boundaries`: Explicit Host event commands, shared contracts within existing packages and source/bundle/actual-package acceptance.
- `technical/administrative-access`: Actual packaged gateway accepts durable events while preserving protected resources and exact metadata.
- `technical/gateway-image-delivery`: Configured event acceptance replaces the unsupported-event exception in the minimal gateway contract.

## Impact

Build on the frozen `index-agent-sessions` parent without changing its artifacts or session-index behavior. Future implementation touches Host event producer/sender/CLI modules, gateway ingress/verifier/registry transaction contracts, and `packages/process-storage` schema, validation and typed operations. Reuse an exported event-contract subpath in that existing package; add no workspace package or gateway dependency. Keep the three gateway workspace devDependencies, pinned `jose`, two-member tarball, embedded UI resources and minimal image context.

Use `write-public-docs` during implementation to update affected public guides, reference, access and local-development pages, with verified synthetic commands. This proposal implements no Gateway API, session index, event routing, subscriptions, jobs, runtime drivers or human-interaction tools. Pending gateway events are an intake handoff only, not delivered messages or resolved approvals. No publication, deployment or live external condition is a completion gate.
