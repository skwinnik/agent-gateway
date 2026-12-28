# Spec Delta

## MODIFIED Requirements

### Requirement: Finite exact route surface

Only exact GET targets `/`, `/assets/admin.css`, `/assets/admin.js`, `/assets/gate.svg`, `/api/admin/status` and the configured registry routes below SHALL enter administrative authorization. Exact `GET /healthz` and `GET /revision` SHALL remain unauthenticated at the gateway. Other raw targets or methods reaching the handler SHALL return empty 404 before authorization or key retrieval, with no normalization, fallback or redirect.

#### Scenario: Parser rejects malformed HTTP

- **WHEN** Node rejects malformed HTTP before the request event, including missing Host or oversized headers
- **THEN** it may fail earlier without administrative data; handler 404/403 and no-store rules apply only to requests reaching the handler

#### Scenario: Unknown request bypasses authorization work

- **WHEN** a request uses a query including bare `?`, case/slash variant, encoding, traversal, absolute-form target, lookalike probe, unknown asset/admin path, or unsupported method including HEAD and OPTIONS
- **THEN** it receives 404 even with a valid assertion and no authorization or key fetch occurs

#### Scenario: Every protected resource requires verification

- **WHEN** each exact protected GET route and registry mutation is requested with administration enabled
- **THEN** no HTML, CSS, script, SVG or status data is sent until that request independently passes verification
- **AND** successful authorized HTML, CSS, JavaScript and SVG requests return 200 with Cache-Control: no-store and Content-Type media types text/html, text/css, text/javascript and image/svg+xml respectively

#### Scenario: Registry route gating

- **WHEN** `GET /api/admin/registry`, `PUT /api/admin/registry/defaults`, `POST /api/admin/registry/links`, `POST /api/admin/registry/links/revoke` or `POST /api/admin/registry/agents/disable` is called without configured enrollment or with an unsupported method, path, query or body shape
- **THEN** it cannot mutate state; unconfigured and unknown routes return empty 404 before key retrieval

### Requirement: Self-contained exact package acceptance

The single Node 24 ESM gateway SHALL embed protected assets, verifier, jose MIT notice and all required React, PKIjs, ASN1js and third-party notices. Packed metadata SHALL match the source after exactly three workspace devDependency rewrites with jose unchanged. Accept only two regular archive members and the existing two-file context. Validation SHALL reject wrong types, duplicate keys and unexpected fields.

#### Scenario: Real package and negative metadata

- **WHEN** actual packed output is validated by devops/package.sh and run without checkout or installed packages
- **THEN** all protected resources, registry operations, status, probes and offline commands work; workspace devDependencies are exactly gateway-probes, process-storage and admin-ui, jose remains exactly 6.3.1, and dependencies/optionalDependencies/peerDependencies remain absent
- **AND** only package/package.json and package/dist/index.mjs are regular members, scratch contains only index.mjs and stamped Dockerfile, and missing/extra/duplicate/linked members, altered jose, dependency drift or unexpected metadata fail normally and with Python optimization
- **AND** the isolated accepted bundle includes the required notices without extra members and serves the protected page without workspace dependencies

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
- **THEN** initial markup shows a non-actionable explanation, empty status fields and neutral reload guidance, not a busy state or actionable Refresh; Refresh appears only when functional

## ADDED Requirements

### Requirement: Protected registry client and CSRF boundary

The protected React entry SHALL render the registry only when the exact bounded registry response succeeds. Registry reads and mutations SHALL be same-origin, no-store, redirect-rejecting and deadline-bound. Every mutation SHALL send a browser-derived exact Origin and require the gateway to compare it with the configured administrative origin after current Access verification; no browser-stored token SHALL substitute for Access.

#### Scenario: Registry interaction and stale response

- **WHEN** the administrator changes defaults, issues or revokes a link, or toggles an agent state
- **THEN** the view shows the committed state, displays a new link only in the issue result, and clears that secret on navigation, hide or reload

#### Scenario: Failed or superseded request

- **WHEN** a registry request fails, redirects, exceeds limits, loses Access or finishes after a newer view request
- **THEN** old registry values and any issued link clear, no stale result reappears, and the view shows neutral unavailability
