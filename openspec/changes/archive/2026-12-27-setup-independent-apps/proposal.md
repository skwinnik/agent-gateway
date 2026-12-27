# Proposal

## Why

Only the gateway currently has an application entry point. The second checkbox in `docs/ledger.md` needs four independently buildable and runnable applications with a small, working shared contract before later integrations can proceed.

## What Changes

- Preserve the gateway's Node 24, port 8080, exact probes, baked revision, rejection behavior and clean shutdown.
- Add separate Agent Host and Telegram one-shot diagnostics: offline identity/help by default and an explicit, bounded, read-only check of both gateway probes.
- Add a standalone, loopback-only Vite gateway-admin entry page with no administrative operations.
- Share real probe definitions and validation through `packages/*`; prohibit application-to-application imports and dependencies, including through shared packages, and keep provider, bot and agent runtime SDKs out of the gateway's dependency closure.
- Provide per-app commands that build required shared dependencies without building or starting sibling apps. Preserve exact actual-tarball validation and the self-contained gateway scratch bundle when workspace dependencies change packed metadata.
- Add test-first local verification and verified public command documentation; complete only the second ledger checkbox after its evidence passes.

## Capabilities

### New Capabilities

- `technical/application-boundaries`: Independent application entry points, shared probe contracts, dependency boundaries and local verification.

### Modified Capabilities

None. `technical/gateway-image-delivery` remains unchanged.

## Impact

Implementation will affect application and shared-package sources, manifests, build configuration, tests, package validation, public command documentation and only the second ledger checkbox. Existing Vite+, pnpm and Node facilities are sufficient; no additional framework or bespoke dependency scanner is planned. Workspace development dependencies and pnpm's packed-manifest rewriting require explicit validation.

Storage, authentication, drivers, polling, the dashboard and other ledger items are deferred. CI and image delivery remain unchanged; real image smoke is already covered by existing PR CI. This change requires no deployment or publication, and adds no work beyond the public project's publication boundary.
