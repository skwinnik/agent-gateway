# Spec Delta

## ADDED Requirements

### Requirement: Separate React entry graphs

`packages/admin-ui` SHALL own reusable React TSX components, real markup, `.css` and `.svg` resources. Protected and standalone entries SHALL compose these components separately. `apps/gateway-admin` SHALL have a TSX entry without the status client or lifecycle. Authored UI programs and markup SHALL NOT use source strings, eval or runtime code generation.

#### Scenario: Serve either entry independently

- **WHEN** standalone dev or preview runs with the gateway stopped
- **THEN** its own React code renders the existing local scaffold, accessible links and disclosure, with no protected entry, status code, credentials, storage or gateway/provider calls, even with query or runtime overrides

#### Scenario: Compile protected assets

- **WHEN** the protected entry is built
- **THEN** only finished browser resources are embedded at build time for `/`, `/assets/admin.css`, `/assets/admin.js` and `/assets/gate.svg`, with no runtime compiler, additional requests for chunks or new routes

#### Scenario: Script unavailable

- **WHEN** JavaScript is disabled, denied or fails to start on the protected page
- **THEN** initial markup shows the read-only explanation, empty fields and neutral reload guidance, not a busy state or actionable Refresh; Refresh appears only when functional

### Requirement: Bounded status client and lifecycle

The typed same-origin status client SHALL validate the exact status response independently of presentation. A separate lifecycle module SHALL own cancellation, visibility and request ordering. Components SHALL render accessible state and user actions. No obsolete work SHALL restore fields or change a newer request's state.

#### Scenario: Response boundaries

- **WHEN** an entry or Refresh receives a response
- **THEN** only complete non-redirected HTTP 200 JSON with valid UTF-8 and exactly the required fields can succeed, including at 1024 bytes; byte 1025 fails regardless of declared length
- **AND** one five-second deadline covers headers, streamed body and validation; failure clears fields without retries or leaking error details

#### Scenario: Supersession, exit and resume

- **WHEN** Refresh supersedes work, the page hides or leaves, a request fails or times out, or the view unmounts
- **THEN** obsolete work is aborted, timers cleared, readers cancelled or released, and late bodies discarded without blocking cleanup; unmount also detaches listeners
- **AND** a hidden entry waits; each visible entry or return including history restoration loads once, without duplicate requests on overlapping events or stale values

### Requirement: Rendered component acceptance

Colocated TS(X) tests SHALL exercise both entries and their modules via `vite-plus/test`, Testing Library, `user-event` and a DOM environment. Handwritten DOM substitutes, executing script strings or matching source text SHALL NOT stand in for behavior.

#### Scenario: Interact and recover

- **WHEN** tests render the real components, navigate by keyboard, activate controls, vary streamed replies and exercise hide, resume and unmount
- **THEN** accessible names, live updates, busy and empty states, recovery, isolation and cleanup are observable; separate real-browser source, dev, preview and actual-package acceptance remains required

## MODIFIED Requirements

### Requirement: Self-contained exact package acceptance

The single Node 24 ESM gateway SHALL embed protected assets, verifier, jose MIT notice and all required React and third-party notices. Packed metadata SHALL match the source after exactly three workspace devDependency rewrites with jose unchanged. Accept only two regular archive members and the existing two-file context. Validation SHALL reject wrong types, duplicate keys and unexpected fields.

#### Scenario: Real package and negative metadata

- **WHEN** actual packed output is validated by devops/package.sh and run without checkout or installed packages
- **THEN** all protected resources, status, probes and offline commands work; workspace devDependencies are exactly gateway-probes, process-storage and admin-ui, jose remains exactly 6.3.1, and dependencies/optionalDependencies/peerDependencies remain absent
- **AND** only package/package.json and package/dist/index.mjs are regular members, scratch contains only index.mjs and stamped Dockerfile, and missing/extra/duplicate/linked members, altered jose, dependency drift or unexpected metadata fail normally and with Python optimization
- **AND** the isolated accepted bundle includes the required notices without extra members and serves the protected page without workspace dependencies
