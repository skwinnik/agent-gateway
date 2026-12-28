# Proposal

## Why

The administrative-access item at `docs/ledger.md:6` requires a single administrator to reach a protected UI and API, while the gateway currently serves only public probes. Establish this boundary before adding administrative operations, with a small read-only status page that proves end-to-end authorization.

## What Changes

- Add opt-in administrative access verified independently by the gateway on every UI, asset and status request using Cloudflare Access human application assertions.
- Expose only exact `GET /`, three fixed UI assets and `GET /api/admin/status` when configured; preserve unauthenticated exact gateway probes and default 404 behavior.
- Render the actual baked revision and actual diskless/configured storage mode, without mutation or storage schema changes.
- Share existing UI resources through private `packages/admin-ui`; keep standalone gateway-admin development and preview unprivileged and independent.
- Bundle the UI and mature `jose@6.3.1` verifier into the existing single-file gateway; maintain exact actual-package validation.
- Add offline synthetic acceptance coverage and implementation-verified public documentation using `write-public-docs`.

## Capabilities

### New Capabilities

- `business/administrative-access`: One administrator can inspect limited gateway status; other people cannot, and unavailable access shows no stale status.
- `technical/administrative-access`: Explicit configuration, exact routing, per-request assertion verification, bounded signing-key retrieval, shared UI resources and isolated package acceptance.

### Modified Capabilities

- `technical/gateway-image-delivery`: Amend only the full Minimal gateway requirement with the narrow opt-in administrative exception.
- `technical/application-boundaries`: Amend only the full Gateway compatibility requirement with that same exception, retaining independent applications and package guarantees.

## Impact

Implementation touches gateway request handling and lifecycle, gateway-admin resource consumption, a new private admin-ui package, manifests/build configuration, `scripts/package.sh`, source fixtures and relevant boundary, UI, probe, storage-lifecycle and package tests. Gateway development dependencies become three workspace packages plus exact `jose@6.3.1`, bundled without runtime package installation. Public docs need precise enabled/disabled behavior and a clear standalone distinction.

A private origin and one self-hosted Cloudflare Access application covering the entire administrative hostname, with a sole Allow policy for one exact email, are external prerequisites only. They are neither implementation tasks nor acceptance dependencies. Scope excludes local logins, roles, registry, business schema, dashboard, future operations, delivery/publication and external setup. Existing storage contracts and offline CLI behavior remain unchanged. All acceptance is local, isolated and pre-merge; no account or deployment is required.
