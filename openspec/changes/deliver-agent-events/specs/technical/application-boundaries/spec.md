# Spec Delta

## MODIFIED Requirements

### Requirement: Gateway compatibility

The application split SHALL preserve the minimal gateway, actual package and configured-route contracts, including the exact exceptions below. Unconfigured and offline behavior SHALL remain unchanged.

#### Scenario: Standalone gateway regression

- **WHEN** the isolated built gateway runs under Node 24
- **THEN** port 8080 serves exactly `ok` for `GET /healthz` and the baked lowercase full 40-character SHA for `GET /revision`, both with status 200; runtime overrides do not change either setting, other requests return 404 except the explicitly configured exact routes in `technical/administrative-access`, `technical/agent-registry-enrollment`, `technical/agent-request-authentication`, `technical/channel-registration`, `technical/destination-access` and `technical/agent-event-delivery`, invalid baked revisions reject startup, and SIGINT and SIGTERM exit cleanly
- **AND** both exact probes remain unauthenticated at the gateway; administration is disabled when its settings are absent and every enabled protected request is independently verified

#### Scenario: Existing default and diagnostic behavior

- **WHEN** enrollment is unconfigured or Agent Host help and diagnostics run
- **THEN** the former route and offline command contracts remain unchanged

#### Scenario: Signed request exception is isolated

- **WHEN** the gateway serves with an agent origin and writable registry store
- **THEN** only exact signed-agent routes enter agent authentication; probes, offline diagnostics and unrelated routes preserve their prior behavior

#### Scenario: Channel exception is isolated

- **WHEN** the gateway serves with configured channel origin and writable gateway v4 or v5 storage
- **THEN** only the exact adapter access check enters bearer authentication; public probes, offline diagnostics and unrelated routes preserve their prior behavior

#### Scenario: Event intake exception is isolated

- **WHEN** configured agent ingress uses writable gateway v5 storage
- **THEN** only exact signed event POST accepts events under `technical/agent-event-delivery`; no new public API or routing endpoint appears and unrelated routes remain unchanged

#### Scenario: Complete configured exception contract

- **WHEN** the application split serves public or configured routes
- **THEN** The application split SHALL preserve all requirements of `technical/gateway-image-delivery`, including the existing minimal gateway contract and actual package validation, with only the opt-in administrative, configured enrollment, configured signed-agent and configured channel exceptions defined in `technical/administrative-access`, `technical/agent-registry-enrollment`, `technical/agent-request-authentication`, `technical/channel-registration`, `technical/destination-access` and `technical/agent-event-delivery`.

### Requirement: Self-contained packaged gateway

The actual gateway tarball SHALL retain exactly two regular members: `package/package.json` and `package/dist/index.mjs`. Packed metadata SHALL match an explicitly derived expected manifest, including pnpm's workspace dependency rewriting. The accepted bundle SHALL run its probe, administrative, registration, signed-agent, tunnel and event boundaries without workspace files or installed packages. Scratch context SHALL contain only that bundle and the revision-stamped Dockerfile.

#### Scenario: Real package and negative fixtures

- **WHEN** the real package is validated and its accepted bundle runs in isolation
- **THEN** exact metadata and member checks pass and probes work without dependency resolution from the checkout
- **AND** extra, missing, duplicate or linked members and unexpected metadata fail validation, including with Python optimization enabled

#### Scenario: Isolated signed-agent package acceptance

- **WHEN** the accepted bundle receives synthetic signed agent requests
- **THEN** it accepts valid signed WSS upgrades, completes AHP initialization and ping, rejects invalid proof, and stores events with durable matching receipts and idempotent retry, without adding package members or changing the exact packed metadata contract

#### Scenario: Accepted package event durability

- **WHEN** an independent native producer and the actual Host CLI submit synthetic events to the isolated accepted gateway entry over verified HTTPS
- **THEN** commit-before-receipt, lost-response recovery, duplicate/conflict, capacity, credential pause, proxy retries and gateway restart match source behavior without AHP availability or installed packages
- **AND** the two regular tarball members, two-file context, exact metadata, three workspace devDependencies, pinned jose and embedded resource/notices contracts remain unchanged

## ADDED Requirements

### Requirement: Explicit event commands and contracts

Host SHALL expose capture, send, status and resume under `events`; gateway SHALL expose offline `events status`, as defined in `technical/agent-event-delivery`. Shared typed event contracts SHALL remain in the existing package graph without a new gateway workspace dependency, application-to-application imports, runtime SDK or browser storage access.

#### Scenario: Usable Host command and unchanged defaults

- **WHEN** actual source or isolated Host captures stdin and sends saved events
- **THEN** capture is atomic and offline, send uses authenticated HTTPS without AHP, and status/resume are offline with strict argument validation
- **AND** existing start, tunnel, help, connect, check and storage commands keep their semantics and default diagnostics remain storage-free

#### Scenario: Node source and public package isolation

- **WHEN** direct Node 24 source and isolated artifacts exercise event commands
- **THEN** source uses real workspace links and explicit TypeScript imports without dist, copied bundles use no checkout dependencies, and accepted gateway tests use the actual package output
- **AND** admin UI resources are prepared once per source suite outside gateway children, delivery helpers use focused devops modules, and all children have hard deadlines and cleanup
