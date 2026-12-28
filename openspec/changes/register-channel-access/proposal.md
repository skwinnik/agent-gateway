# Proposal

## Why

The gateway can enroll agents but has no durable channel identity or chat access policy. This ledger step establishes administrator controlled destinations and a current-policy boundary before later session, routing and delivery work can use them.

## What Changes

- Register individual enabled or disabled channels and opaque top-level chat destinations; issue or rotate one active adapter bearer per channel, reveal it once, and persist only its verifier.
- Let the administrator replace each chat's explicit agent allowlist. Missing or empty grants deny access, and disabled agents remain ineligible.
- Give a bounded authenticated adapter access check for opaque chats and topic mappings. Topics inherit a fixed parent in the same channel; stale reports cannot change that parent or restore revoked access.
- Define immutable authorization scope stamps and current-policy rechecks so revocation invalidates active scopes and pending work even after a later regrant.
- Extend the existing protected React registry view and exact same-origin administration API, with local source, browser and accepted-package verification. Upgrade only gateway SQLite v3 to v4; retain probes, enrollment and signed attempts.
- Add implementation-verified public reader documentation through the `write-public-docs` workflow during implementation.

## Capabilities

### New Capabilities

- `business/channel-registration`: Administrator outcomes for individual channels, adapter credentials and chat registration.
- `business/destination-access`: Per-chat agent visibility, topic inheritance, isolation and revocation outcomes.
- `technical/channel-registration`: Bounded channel persistence, token verification, exact admin operations and adapter authentication.
- `technical/destination-access`: Transactional grants, topic mapping, access checks and immutable current-policy scope contracts.

### Modified Capabilities

- `business/administrative-access`: Add channel and destination controls to the protected view.
- `technical/administrative-access`: Admit only the new exact protected operations and extend the React client lifecycle.
- `technical/durable-process-storage`: Validate and atomically migrate gateway v3 to v4 while retaining older role migrations and limits.
- `technical/application-boundaries`: Include the opt-in channel boundary in the gateway's otherwise exact route contract.
- `technical/gateway-image-delivery`: Recognize only the configured channel access exception in the minimal packed gateway contract.

## Impact

Gateway registry operations, gateway HTTP dispatch, shared process-storage schema and validation, shared admin-ui resources, source and accepted-package fixtures, and public reader documentation. No provider identifiers or provider secrets enter the gateway. Later SSE, jobs, sessions, bindings, Telegram polling, tunnels and dashboard work remain separate ledger steps.
