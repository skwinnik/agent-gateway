# technical/application-boundaries Specification

## Purpose

Define independently buildable and runnable gateway, Agent Host, Telegram and admin applications with shared probe contracts and isolated dependencies.

## Requirements

### Requirement: Independent application commands

The workspace SHALL provide gateway, agent-host, telegram and gateway-admin applications under `apps/*`. Each SHALL have documented root-invoked build and run commands that include needed shared dependencies but neither build nor start sibling applications. Root build SHALL respect dependency order.

#### Scenario: Build and run one application

- **WHEN** each application's documented commands run with generated output initially absent and sibling processes stopped
- **THEN** its required shared packages build first, it runs successfully, and sibling application output and processes remain absent

### Requirement: Shared contract and dependency direction

A small package under `packages/*` SHALL supply probe paths, exact health content and revision validation used by the gateway and both diagnostic clients. Applications SHALL NOT import or depend on sibling applications directly or through shared code. The gateway's direct and transitive dependencies SHALL exclude provider, bot and agent runtime SDKs.

#### Scenario: Inspect consumers and dependency closure

- **WHEN** source imports, manifests, the lockfile and resolved dependency trees are inspected
- **THEN** all three consumers use the real probe contract, shared packages have no application dependencies, and the gateway's complete dependency closure contains no provider, bot or agent runtime SDK

### Requirement: Gateway compatibility

The application split SHALL preserve all requirements of `technical/gateway-image-delivery`, including the existing minimal gateway contract and actual package validation, with only the opt-in administrative, configured enrollment, configured signed-agent and configured channel exceptions defined in `technical/administrative-access`, `technical/agent-registry-enrollment`, `technical/agent-request-authentication`, `technical/channel-registration` and `technical/destination-access`.

#### Scenario: Standalone gateway regression

- **WHEN** the isolated built gateway runs under Node 24
- **THEN** port 8080 serves exactly `ok` for `GET /healthz` and the baked lowercase full 40-character SHA for `GET /revision`, both with status 200; runtime overrides do not change either setting, other requests return 404 except the explicitly configured exact routes in `technical/administrative-access`, `technical/agent-registry-enrollment`, `technical/agent-request-authentication`, `technical/channel-registration` and `technical/destination-access`, invalid baked revisions reject startup, and SIGINT and SIGTERM exit cleanly
- **AND** both exact probes remain unauthenticated at the gateway; administration is disabled when its settings are absent and every enabled protected request is independently verified

#### Scenario: Existing default and diagnostic behavior

- **WHEN** enrollment is unconfigured or Agent Host help and diagnostics run
- **THEN** the former route and offline command contracts remain unchanged

#### Scenario: Signed request exception is isolated

- **WHEN** the gateway serves with an agent origin and writable registry store
- **THEN** only exact signed-agent routes enter agent authentication; probes, offline diagnostics and unrelated routes preserve their prior behavior

#### Scenario: Channel exception is isolated

- **WHEN** the gateway serves with configured channel origin and writable gateway v4 storage
- **THEN** only the exact adapter access check enters bearer authentication; public probes, offline diagnostics and unrelated routes preserve their prior behavior

### Requirement: Offline diagnostic entry points

Agent Host and Telegram SHALL each provide a distinct one-shot command. No arguments SHALL print application identity and usage; `--help` SHALL print usage. Both SHALL exit zero without network access or requiring configuration, storage or credentials. Unknown commands or malformed arguments SHALL exit nonzero before network access.

#### Scenario: Run without integrations

- **WHEN** either built command runs with no arguments or `--help` in an isolated environment with no gateway
- **THEN** it identifies its own application, explains the explicit gateway check and exits zero without starting a service or contacting a provider

### Requirement: Bounded explicit gateway check

Each diagnostic SHALL accept `check --gateway <origin>` and issue only read-only GET requests to `/healthz` and `/revision`. Only HTTP(S) origins without credentials, non-root paths, queries or fragments SHALL be accepted. Success SHALL require both status-200 responses, body exactly `ok` and a lowercase 40-character hexadecimal revision. Redirects SHALL be rejected. Total execution including body reads SHALL be bounded to five seconds, with a 1 KiB limit per response body and no retries.

#### Scenario: Both exact probes succeed

- **WHEN** either diagnostic checks a local synthetic server returning both valid probes
- **THEN** it exits zero, identifies the checked revision, and the server observes only the two exact GET probes

#### Scenario: Input or response is invalid

- **WHEN** arguments are missing, duplicated or unknown, the origin is invalid, or either response redirects, has non-200 status, malformed content, extra whitespace or an oversized body
- **THEN** the diagnostic exits nonzero with a useful error, sends no request for invalid input, and never follows a redirect

#### Scenario: Transport or body stalls

- **WHEN** connection establishment fails, a response disconnects, headers stall or a body stalls after headers
- **THEN** the diagnostic exits nonzero within the deadline, cancels outstanding reads and leaves no running process

### Requirement: Standalone nonprivileged admin entry page

Gateway-admin SHALL build and serve a local entry page independently of the gateway. Development and preview servers SHALL bind to loopback. The page SHALL explain its scaffold status, require no credentials and expose no administrative operations or gateway/provider requests. It SHALL remain usable on desktop and mobile viewports.

#### Scenario: Open with all other applications stopped

- **WHEN** the page is opened at desktop and mobile widths with other applications stopped
- **THEN** its title and explanatory content render without horizontal overflow or console errors, keyboard navigation works for any controls, and network activity is limited to its local assets and development tooling

### Requirement: Self-contained packaged gateway

The actual gateway tarball SHALL retain exactly two regular members: `package/package.json` and `package/dist/index.mjs`. Packed metadata SHALL match an explicitly derived expected manifest, including pnpm's workspace dependency rewriting. The accepted bundle SHALL run its probe, administrative, registration, signed-agent and tunnel boundaries without workspace files or installed packages. Scratch context SHALL contain only that bundle and the revision-stamped Dockerfile.

#### Scenario: Real package and negative fixtures

- **WHEN** the real package is validated and its accepted bundle runs in isolation
- **THEN** exact metadata and member checks pass and probes work without dependency resolution from the checkout
- **AND** extra, missing, duplicate or linked members and unexpected metadata fail validation, including with Python optimization enabled

#### Scenario: Isolated signed-agent package acceptance

- **WHEN** the accepted bundle receives synthetic signed agent requests
- **THEN** it accepts valid signed WSS upgrades, completes AHP initialization and ping, rejects invalid proof, and keeps events unsupported, without adding package members or changing the exact packed metadata contract

### Requirement: Strict typed workspace coverage

All four applications and the three shared packages SHALL use strict TypeScript ESM for sources, Vite/build/test configurations and adjacent TS(X) tests. Handwritten JavaScript alternatives, `any`, unsafe casts, non-null assertions as proof, permissive stubs, checking exclusions and type or lint suppressions SHALL NOT be used.

#### Scenario: Check real errors

- **WHEN** representative type errors are introduced separately into application source, shared source, adjacent tests and configurations
- **THEN** root `pnpm check` rejects each error and passes after correction without weakening coverage

### Requirement: Explicit checked boundaries

Exports and nontrivial inputs/results SHALL have explicit types. Untrusted values SHALL enter as unknowns and undergo runtime narrowing before use. Typed transaction capabilities SHALL preserve operation argument and result relationships.

#### Scenario: Validate boundary data

- **WHEN** JSON, SQLite rows, HTTP/DNS callbacks, cancellation state or transaction operations cross boundaries
- **THEN** invalid values are rejected and valid values retain precise types without unsafe assertions

### Requirement: Direct source and independent builds

Node applications SHALL run directly from erasable TypeScript under native Node 24 without `dist`; browser source SHALL run through Vite. Each application SHALL also build independently using local Vite+, producing self-contained output; emitted `.mjs` is permitted. Executable helper programs SHALL reside in readable source modules, not strings.

#### Scenario: Run source and isolated output

- **WHEN** source commands run with generated output absent and each application builds with sibling outputs absent
- **THEN** workspace imports resolve, source runs, and isolated outputs preserve existing commands, revision identity, process isolation, deadlines and cleanup

### Requirement: Checked behavioral regression coverage

Adjacent TS(X) behavior tests SHALL run through `vite-plus/test` under `pnpm test`. Module tests SHALL exercise public behavior rather than matching source text. UI tests follow `technical/administrative-access`.

#### Scenario: Verify preserved contracts

- **WHEN** local or isolated pre-merge acceptance runs
- **THEN** source, copied-bundle and actual accepted-package suites retain their distinct inputs and exercise the applicable probe, diagnostic, access, cancellation, storage fault/crash and role-isolation contracts

### Requirement: Explicit Agent Host enrollment command

Agent Host SHALL provide a one-shot `connect --state-dir <absolute-directory>` command that reads the enrollment link through hidden input, keeps the token out of arguments and logs, and requires protected local state. Existing no-argument, help, check and storage commands SHALL retain their offline behavior.

#### Scenario: Run source and packed host

- **WHEN** a host connects with a synthetic local gateway and restarts from the same state directory
- **THEN** the command completes with a saved identity and later startup reuses it without a new key or registration request

#### Scenario: Other commands stay offline

- **WHEN** help, storage status or a malformed diagnostic command runs with enrollment configuration present
- **THEN** its prior offline result applies without consuming input or contacting the gateway

### Requirement: Explicit Agent Host tunnel command

Agent Host SHALL provide `tunnel --state-dir <absolute-directory>` as an opt-in persistent command using saved enrollment state and existing optional proxy configuration. `start` SHALL remain a one-shot offline identity check. Help, diagnostics, connect and storage commands SHALL retain their existing behavior; malformed tunnel arguments SHALL fail before network access.

#### Scenario: Source and isolated Host CLI

- **WHEN** the actual source or isolated built Host CLI runs `tunnel` with valid protected state
- **THEN** it opens signed WSS, serves root initialization and ping and follows the bounded lifecycle in `technical/agent-tunnels`

#### Scenario: Offline and invalid invocations

- **WHEN** `start`, help or storage commands run, or tunnel arguments are malformed
- **THEN** no tunnel starts and the applicable one-shot exit result is preserved

### Requirement: Independent tunnel interoperability acceptance

Isolated local or pre-merge CI acceptance SHALL exercise real signed WSS through source processes, isolated bundles and the actual accepted gateway package. It SHALL include the actual Host CLI and a native peer that does not import Host or gateway signing or AHP implementation code. Test-only transport redirection SHALL preserve TLS hostname verification, SNI, Host and signed authority.

#### Scenario: Independent native peer and accepted package

- **WHEN** an independently implemented native peer signs an upgrade and serves AHP to the isolated accepted gateway entry
- **THEN** fresh proof, standard initialization, ping, replacement, disable and reconnect behavior match source serving without installed dependencies or access to the checkout

#### Scenario: Existing acceptance remains active

- **WHEN** tunnel acceptance runs locally before merge
- **THEN** existing probe, offline command, storage, enrollment, authentication, admin, channel and browser suites retain their distinct source, bundle and accepted-package coverage

#### Scenario: Complete evidence before merge

- **WHEN** the implementation candidate is considered for merge into main
- **THEN** every task has recorded commands or checks, candidate revision/artifact, exit results and relevant assertions from isolated synthetic fixtures, including documentation verification
- **AND** combined regression and source, copied-bundle and actual accepted-package acceptance have passed on the final candidate before merge; deployed services, real credentials, publication and post-merge checks are not completion evidence
