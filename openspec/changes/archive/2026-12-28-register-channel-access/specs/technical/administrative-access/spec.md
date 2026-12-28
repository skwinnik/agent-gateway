# Spec Delta

## MODIFIED Requirements

### Requirement: Finite exact route surface

Only the exact administrative GET targets and configured registry and channel management routes SHALL enter administrative authorization. The two exact probes SHALL stay public. Other raw targets or methods reaching the administrative handler SHALL return empty 404 before key retrieval, without normalization, fallback or redirect. Configured exact registration, signed-agent and adapter routes SHALL use their own authentication, not administrative Access.

#### Scenario: Exact administrative and public targets

- **WHEN** a request targets `/`, `/assets/admin.css`, `/assets/admin.js`, `/assets/gate.svg`, `/api/admin/status`, `/healthz` or `/revision` with GET, or an exact configured registry or channel-management route
- **THEN** only the administrative, registry and channel-management targets enter human authorization; the two probes remain public

#### Scenario: Parser rejects malformed HTTP

- **WHEN** Node rejects malformed HTTP before the request event, including missing Host or oversized headers
- **THEN** it may fail earlier without administrative data; handler 404/403 and no-store rules apply only to requests reaching the handler

#### Scenario: Unknown request bypasses authorization work

- **WHEN** a request uses a query including bare `?`, case/slash variant, encoding, traversal, absolute-form target, lookalike probe, unknown asset/admin path, or unsupported method including HEAD and OPTIONS
- **THEN** it receives 404 even with a valid assertion and no authorization or key fetch occurs

#### Scenario: Every protected resource requires verification

- **WHEN** each exact protected GET route and registry or channel-management mutation is requested with administration enabled
- **THEN** no HTML, CSS, script, SVG or status data is sent until that request independently passes verification
- **AND** successful authorized HTML, CSS, JavaScript and SVG requests return 200 with Cache-Control: no-store and Content-Type media types text/html, text/css, text/javascript and image/svg+xml respectively

#### Scenario: Registry route gating

- **WHEN** `GET /api/admin/registry`, `PUT /api/admin/registry/defaults`, `POST /api/admin/registry/links`, `POST /api/admin/registry/links/revoke` or `POST /api/admin/registry/agents/disable` is called without configured enrollment or with an unsupported method, path, query or body shape
- **THEN** it cannot mutate state; unconfigured and unknown routes return empty 404 before key retrieval

#### Scenario: Agent routes bypass administrative key retrieval

- **WHEN** an exact configured signed agent route receives an agent proof without a human Access assertion
- **THEN** it enters agent authentication without fetching administrative keys or exposing an administrative resource

#### Scenario: Channel management and adapter separation

- **WHEN** an exact channel-management route is configured with writable gateway storage, or the separately configured channel access route receives an adapter bearer
- **THEN** channel management requires current human Access verification and same-origin mutation checks; adapter access does not fetch administrative keys or expose administrative data

### Requirement: Protected registry client and CSRF boundary

The protected React entry SHALL render registry and channel controls only when their respective exact bounded responses succeed. Registry and channel reads and mutations SHALL be same-origin, no-store, redirect-rejecting and deadline-bound. Every mutation SHALL send a browser-derived exact Origin and require the gateway to compare it with the configured administrative origin after current Access verification; no browser-stored token SHALL substitute for Access.

#### Scenario: Registry interaction and stale response

- **WHEN** the administrator changes defaults, issues or revokes a link, or toggles an agent state
- **THEN** the view shows the committed state, displays a new link only in the issue result, and clears that secret on navigation, hide or reload

#### Scenario: Failed or superseded request

- **WHEN** a registry request fails, redirects, exceeds limits, loses Access or finishes after a newer view request
- **THEN** old registry values and any issued link clear, no stale result reappears, and the view shows neutral unavailability

#### Scenario: Channel view lifecycle

- **WHEN** a channel view is hidden, restored, navigated away from, denied Access or superseded by a newer request
- **THEN** previous channel values and any newly issued bearer clear, obsolete responses cannot restore them, and a visible return fetches current state
