# technical/administrative-access Specification

## Purpose

Enforce a finite, opt-in administrative HTTP surface independently at the gateway, while preserving public probes, offline commands and standalone application boundaries. This capability implements the outcomes in `business/administrative-access`.

## Requirements

### Requirement: Explicit serving configuration

Administration SHALL require all four settings `GATEWAY_ADMIN_HOST`, `GATEWAY_ACCESS_ISSUER`, `GATEWAY_ACCESS_AUD` and `GATEWAY_ADMIN_EMAIL`. All absent SHALL disable administration. Any explicit empty, partial or invalid combination SHALL fail serving startup before storage opening or listen, exiting 1 with only `gateway: administrative configuration invalid`.

#### Scenario: Validate the complete configuration

- **WHEN** serving starts with administrative settings
- **THEN** Host must be a canonical lowercase DNS name without port, issuer exactly `https://<team>.cloudflareaccess.com` with one valid DNS team label and no slash, credentials, port, path, query or fragment, AUD exactly 64 lowercase hexadecimal characters, and email one ASCII mailbox of 1–254 characters with one nonempty local part and valid DNS domain, no whitespace, controls or lists
- **AND** values are not silently normalized and email comparison preserves exact case

#### Scenario: Disabled or invalid configuration

- **WHEN** all settings are absent or any explicitly supplied combination is incomplete or invalid
- **THEN** absence keeps administrative requests at 404 without key retrieval, while invalid configuration prevents listening and reveals no configured values

### Requirement: Offline command separation

Gateway help, malformed argument handling and storage commands SHALL dispatch independently of administrative configuration and remain offline. Existing storage and diagnostic contracts SHALL remain unchanged.

#### Scenario: Offline invocation with invalid administrative settings

- **WHEN** help, storage init/status or malformed arguments run with partial or invalid administrative settings
- **THEN** existing command results and validation apply without listener or key retrieval, and no administrative configuration error replaces the command result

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

### Requirement: Trusted human application assertion

The gateway SHALL verify a trusted RS256 signature and exact configured issuer, AUD membership, `type=app`, nonblank string `sub` and exact signed administrator email. Service-token assertions SHALL be rejected. Compact tokens SHALL be at most 16 KiB with three nonempty base64url segments, RS256 and a nonblank kid of at most 128 characters; unsupported critical headers SHALL fail. Token-supplied key locations SHALL NOT control retrieval.

#### Scenario: Reject malformed compact input before fetching

- **WHEN** compact size, three nonempty base64url segments, protected-header syntax, RS256, kid or critical-header constraints fail local checks
- **THEN** the request receives empty 403 with no-store without key retrieval
- **AND** otherwise well-formed tokens with invalid signatures or claims may require keys before rejection and still return no administrative data

#### Scenario: Human assertion succeeds

- **WHEN** a correctly signed human application assertion contains the exact issuer and email, nonblank subject, and AUD as an equal string or member of a nonempty string array
- **THEN** it qualifies only after all required time checks also pass

#### Scenario: Signature or identity is unsuitable

- **WHEN** signature or algorithm is invalid, issuer/audience/email differs, required identity is missing or mistyped, type is not app, or a service assertion lacks human email or contains service-token subject claims such as common_name
- **THEN** no administrative data is returned, even if a separate email header names the administrator

### Requirement: Current time and repeated verification

Every protected request SHALL require finite integer NumericDate exp, nbf and iat with zero tolerance: `iat <= now`, `nbf <= now < exp`, `iat <= exp` and `nbf < exp`. Time SHALL be checked against current wall time after asynchronous work and immediately before response. Authorization decisions SHALL NOT be cached.

#### Scenario: Token expires during verification

- **WHEN** a valid signature awaits key retrieval or asynchronous verification until its expiry
- **THEN** the current-time check denies the request without data

#### Scenario: Repeated request loses eligibility

- **WHEN** the same assertion is reused after expiration, or a subsequent request has no assertion or a wrong identity
- **THEN** it is denied despite an earlier successful request and warm signing-key cache

### Requirement: Fixed bounded signing-key transport

Signing keys SHALL come only from GET at the configured issuer plus `/cdn-cgi/access/certs`, with TLS validation, no redirects and no request credentials. Fetching SHALL finish or abort within three seconds including DNS, connection, headers, body and parsing, with a streamed 64 KiB cap. Verification SHALL finish within four seconds; at most 64 administrative verifications SHALL run concurrently, with excess denied without fetch.

#### Scenario: Key service failure or excessive response

- **WHEN** the key endpoint redirects, returns non-200, malformed content, more than 64 KiB, disconnects or stalls during DNS, headers or body
- **THEN** affected requests fail closed within the deadlines, cancel reads and do not follow redirects, retry or contact another endpoint

#### Scenario: Validate the complete key set

- **WHEN** a key response completes
- **THEN** it must be a JSON object with 1–16 unique-kid RSA signing JWKs supporting RS256 and at least 2048-bit modulus; malformed, ambiguous, private, non-signing or algorithm-incompatible keys reject the set before caching

### Requirement: Shared bounded key rotation

The gateway SHALL share one validated key set for five minutes from successful validation using monotonic time and coalesce concurrent fetches. Cold/expired cache or unknown kid SHALL permit at most one refresh per request and one attempt per 30 seconds from attempt start, including failures. Successful refresh SHALL replace the whole set; failed refresh SHALL NOT extend freshness or enable stale-key use.

#### Scenario: Rotation and removal

- **WHEN** an unknown kid appears outside cooldown and refresh succeeds
- **THEN** concurrent callers share one fetch, the new key can verify its assertion, removed keys cease to qualify, and each request still checks its own signature and claims

#### Scenario: Cooldown and failed refresh

- **WHEN** repeated unknown kids arrive during cooldown or refresh fails
- **THEN** no queued retry occurs, unknown or expired keys deny access, still-fresh known keys remain usable, and invalid signatures with known kids do not trigger refresh
- **AND** cached keys and valid assertions are documented as bounded reuse, not instantaneous revocation

### Requirement: Minimal typed read-only status

Authorized `GET /api/admin/status` SHALL return 200 JSON with exactly `revision: string` and `storageMode: "diskless" | "configured"`. Revision SHALL be the actual baked lowercase 40-character SHA; configured SHALL mean the explicitly selected store successfully opened. Status SHALL perform no mutation or per-request database inspection and expose no paths, identities or other fields.

#### Scenario: Compare actual serving modes

- **WHEN** authorized status is requested from diskless and successfully configured gateway processes
- **THEN** each reports its actual mode and baked revision despite runtime revision overrides; invalid configured storage prevents startup instead of reporting diskless fallback

### Requirement: Protected live status presentation

The protected page SHALL fetch same-origin status on entry and explicit Refresh, render both validated fields as text and retain the existing accessible desktop/mobile design. Fetch SHALL reject redirects, exceed neither five seconds nor 1 KiB, and use no-store. Only the exact typed status object SHALL be accepted. Failure SHALL clear previous values and display neutral unavailability without automatic retries or persistent browser storage.

#### Scenario: Real status request and failure recovery

- **WHEN** the page loads or Refresh is activated
- **THEN** old fields clear before the request, valid revision and mode render, and denial, network failure, malformed/extra fields or oversized response leaves no stale values

#### Scenario: Browser resumes or responses race

- **WHEN** the page hides or unloads, resumes from history, or earlier fetches finish after a later request
- **THEN** old status clears on hiding/pagehide, pageshow or visibility return obtains fresh status, and late responses cannot restore stale data

### Requirement: Shared resources and unprivileged standalone mode

Private `packages/admin-ui` SHALL be the sole source of UI resources consumed independently by gateway and gateway-admin without sibling source/dist imports. Standalone dev and preview SHALL remain loopback-only, credential-free scaffolds with no administrative functionality or API requests. Browser code SHALL have no storage dependency or database access.

#### Scenario: Independent builds and standalone browsing

- **WHEN** each application builds with sibling output absent, and standalone dev/preview opens with sibling processes stopped
- **THEN** shared resources build without sibling applications, desktop/mobile layout and keyboard access work, and standalone traffic contains only local assets and development tooling with no status script or API requests
- **AND** query or runtime inputs cannot enable protected mode in standalone output

### Requirement: Self-contained exact package acceptance

The single Node 24 ESM gateway SHALL embed protected assets, administrative and agent verifiers, jose MIT notice and all required React, PKIjs, ASN1js, request-signature-library, WebSocket-library and third-party notices. Packed metadata SHALL match the source after exactly three workspace devDependency rewrites with jose unchanged. Accept only two regular archive members and the existing two-file context. Validation SHALL reject wrong types, duplicate keys and unexpected fields.

#### Scenario: Real package and negative metadata

- **WHEN** actual packed output is validated by devops/package.sh and run without checkout or installed packages
- **THEN** all protected resources, registry operations, status, probes and offline commands work; workspace devDependencies are exactly gateway-probes, process-storage and admin-ui, jose remains exactly 6.3.1, and dependencies/optionalDependencies/peerDependencies remain absent
- **AND** only package/package.json and package/dist/index.mjs are regular members, scratch contains only index.mjs and stamped Dockerfile, and missing/extra/duplicate/linked members, altered jose, dependency drift or unexpected metadata fail normally and with Python optimization
- **AND** the isolated accepted bundle includes the required notices without extra members and serves the protected page without workspace dependencies

#### Scenario: Packed agent authentication

- **WHEN** the actual accepted two-member gateway package runs isolated with synthetic configured agent origin and registry storage
- **THEN** exact signed agent requests receive the same bounded authentication outcomes as source serving, with successful valid tunnel upgrades and AHP initialization/ping while events remain 501 without receipts, without adding archive members or runtime dependency resolution

#### Scenario: Packaged live revocation

- **WHEN** an authorized administrative disable commits while the accepted package has a live tunnel
- **THEN** that tunnel closes even if the response is cancelled after commit, and protected routes still independently require current human authorization

### Requirement: Administrative lifecycle cleanup

Shutdown SHALL stop accepting requests, abort shared key transport and waiters, destroy request sockets, clear timers/cache and close storage exactly once. SIGINT/SIGTERM during pending verification SHALL exit cleanly within five seconds under normal local filesystem conditions. Startup/listen/cleanup failures SHALL retain nonzero outcomes. Client disconnect SHALL cancel only its waiter while other requests remain active.

#### Scenario: Signal while keys are pending

- **WHEN** SIGINT or SIGTERM arrives during key headers or body reads in diskless or configured mode
- **THEN** pending requests and transport terminate without later data or unhandled rejections, storage closes once, and a fresh configured process can reopen it

### Requirement: External boundary and offline acceptance

Documentation SHALL identify a private origin and one self-hosted Cloudflare Access app over the entire hostname with a sole Allow policy for one exact email as external prerequisites. Gateway verification SHALL remain independent. Acceptance SHALL be local, isolated and pre-merge, without accounts, external traffic, deployment, publication or main-only CI.

#### Scenario: Verify without external services

- **WHEN** source and actual accepted-package tests use ephemeral synthetic keys, real signatures and loopback JWKS through test-only transport
- **THEN** they exercise authorization, rotation, failures, repeated verification, configuration and lifecycle without production endpoint overrides or signature mocks
- **AND** real desktop/mobile Chromium tests use a test-only loopback proxy injecting assertions upstream without giving the browser a JWT, while standalone dev and preview are checked separately

#### Scenario: Explain the external trust boundary

- **WHEN** readers consult implementation-verified public docs
- **THEN** they can distinguish gateway public probes from whole-host edge policy, standalone scaffold from protected status, and offline CLI from administrative HTTP; docs cite Cloudflare application-token and validating-json guidance without claiming instantaneous revocation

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
