# Spec Delta

## MODIFIED Requirements

### Requirement: Finite exact route surface

Only the exact administrative GET targets and configured registry routes SHALL enter administrative authorization. The two exact probes SHALL stay public. Other raw targets or methods reaching the administrative handler SHALL return empty 404 before key retrieval, without normalization, fallback or redirect. Separately configured exact registration and signed-agent routes SHALL follow their agent contracts without administrative authorization.

#### Scenario: Exact administrative and public targets

- **WHEN** a request targets `/`, `/assets/admin.css`, `/assets/admin.js`, `/assets/gate.svg`, `/api/admin/status`, `/healthz` or `/revision` with GET, or an exact configured registry route
- **THEN** only the administrative and registry targets enter human authorization; the two probes remain public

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

#### Scenario: Agent routes bypass administrative key retrieval

- **WHEN** an exact configured signed agent route receives an agent proof without a human Access assertion
- **THEN** it enters agent authentication without fetching administrative keys or exposing an administrative resource

### Requirement: Raw header identity and neutral denials

Eligible administrative requests reaching the handler SHALL require one exact configured Host value and one `Cf-Access-Jwt-Assertion`, counted case-insensitively in raw headers before joining. Host failure SHALL return empty 404; assertion or verification failure SHALL return empty 403. Forwarded headers, cookies, separate email headers and service/agent/channel credentials SHALL NOT authorize requests. Administrative responses and denials SHALL use `Cache-Control: no-store`.

#### Scenario: Ambiguous or substituted identity

- **WHEN** a request reaches the handler and Host is absent, duplicated, comma-combined or mismatched, or the assertion is absent, duplicated, comma-combined or has locally detectable malformed compact syntax
- **THEN** the appropriate empty 404 or 403 is returned without key retrieval, irrespective of forwarded host, cookies or separate identity headers

#### Scenario: Verification cannot establish access

- **WHEN** signature, claims, time checks, key retrieval or verification capacity fails
- **THEN** the response is empty 403 with no-store, without login redirects or challenges; logs and errors omit assertions, emails, hosts, key bodies, upstream error details and paths

#### Scenario: Agent proof cannot authorize administration

- **WHEN** an agent credential or signed agent request targets an administrative route
- **THEN** it gains no administrative access without that route's current human assertion

### Requirement: Self-contained exact package acceptance

The single Node 24 ESM gateway SHALL embed protected assets, administrative and agent verifiers, jose MIT notice and all required React, PKIjs, ASN1js, request-signature-library and third-party notices. Packed metadata SHALL match the source after exactly three workspace devDependency rewrites with jose unchanged. Accept only two regular archive members and the existing two-file context. Validation SHALL reject wrong types, duplicate keys and unexpected fields.

#### Scenario: Real package and negative metadata

- **WHEN** actual packed output is validated by devops/package.sh and run without checkout or installed packages
- **THEN** all protected resources, registry operations, status, probes and offline commands work; workspace devDependencies are exactly gateway-probes, process-storage and admin-ui, jose remains exactly 6.3.1, and dependencies/optionalDependencies/peerDependencies remain absent
- **AND** only package/package.json and package/dist/index.mjs are regular members, scratch contains only index.mjs and stamped Dockerfile, and missing/extra/duplicate/linked members, altered jose, dependency drift or unexpected metadata fail normally and with Python optimization
- **AND** the isolated accepted bundle includes the required notices without extra members and serves the protected page without workspace dependencies

#### Scenario: Packed agent authentication

- **WHEN** the actual accepted two-member gateway package runs isolated with synthetic configured agent origin and registry storage
- **THEN** exact signed agent requests receive the same bounded authentication and unsupported-operation outcomes as source serving, without adding archive members or runtime dependency resolution
