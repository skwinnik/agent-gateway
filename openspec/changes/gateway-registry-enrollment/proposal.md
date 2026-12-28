# Proposal

## Why

The gateway can verify one administrator and hold durable process metadata, but it cannot yet issue agent identities or let an Agent Host enroll. This change completes the next ledger step so an administrator can manage a persistent registry and independent agents can obtain credentials without introducing later tunnel or event protocols.

## What Changes

- Add a protected React registry view for enrollment defaults, issuing a single-use link displayed once, revoking unused links, listing registered agents including offline and disabled entries, and disabling or re-enabling registrations.
- Add a configured, separate HTTPS agent origin, a bounded registration endpoint, proof-of-possession CSR validation, a dedicated local issuer, durable atomic token consumption and identity assignment, and an Agent Host enrollment command with locally persisted key and identity.
- **BREAKING for configured administration:** Extend the previously read-only status interface and exact-route allowlist with explicitly named registry operations. Existing status, Access verification, neutral denials and standalone local entry behavior remain in force.
- **BREAKING for initialized enrollment stores:** Introduce a versioned gateway registry and Agent Host identity schemas with explicit migration and rejection of unsupported or foreign state; retain role isolation, WAL/FULL durability and offline inspection semantics.
- Extend local and isolated acceptance, package notices and public documentation. Exclude signatures for tunnel/events, proxy headers, WSS, event ingress, channel/routing management and the full dashboard.

## Capabilities

### New Capabilities

- `business/agent-registry`: Administrator and agent enrollment outcomes, link lifecycle, persistent identity and disable behavior.
- `technical/agent-registry-enrollment`: Exact registry API, enrollment protocol, cryptographic trust, local identity, persistence, limits and failure handling.

### Modified Capabilities

- `business/administrative-access`: Permit the registry management actions while preserving restricted status and standalone behavior.
- `technical/administrative-access`: Extend the finite protected routes, browser client and response rules only for registry operations.
- `technical/application-boundaries`: Allow the new Agent Host connect command without weakening independent builds.
- `technical/durable-process-storage`: Add versioned gateway registry and Agent Host identity state while keeping Telegram and durability rules.
- `technical/gateway-image-delivery`: Add the explicitly configured registration route to the minimal gateway exception and retain exact packed acceptance.

## Impact

Affected areas are `apps/gateway`, `apps/agent-host`, `packages/admin-ui`, the existing `packages/process-storage` contract, adjacent tests, actual gateway package validation and relevant `public-docs/` pages. The gateway retains exactly its three workspace devDependencies. Add reviewed, pinned PKIjs 4.0.1 and ASN1js 4.1.0 with the existing minimum release age, package integrity and bundled notices. No deployment, publication, secrets, other projects or later ledger steps are part of this change.
