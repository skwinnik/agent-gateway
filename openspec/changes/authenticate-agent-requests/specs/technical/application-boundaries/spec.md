# Spec Delta

## MODIFIED Requirements

### Requirement: Gateway compatibility

The application split SHALL preserve all requirements of `technical/gateway-image-delivery`, including the existing minimal gateway contract and actual package validation, with only the opt-in administrative, configured enrollment and configured signed-agent exceptions defined in `technical/administrative-access`, `technical/agent-registry-enrollment` and `technical/agent-request-authentication`.

#### Scenario: Standalone gateway regression

- **WHEN** the isolated built gateway runs under Node 24
- **THEN** port 8080 serves exactly `ok` for `GET /healthz` and the baked lowercase full 40-character SHA for `GET /revision`, both with status 200; runtime overrides do not change either setting, other requests return 404 except the explicitly configured exact routes in `technical/administrative-access`, `technical/agent-registry-enrollment` and `technical/agent-request-authentication`, invalid baked revisions reject startup, and SIGINT and SIGTERM exit cleanly
- **AND** both exact probes remain unauthenticated at the gateway; administration is disabled when its settings are absent and every enabled protected request is independently verified

#### Scenario: Existing default and diagnostic behavior

- **WHEN** enrollment is unconfigured or Agent Host help and diagnostics run
- **THEN** the former route and offline command contracts remain unchanged

#### Scenario: Signed request exception is isolated

- **WHEN** the gateway serves with an agent origin and writable registry store
- **THEN** only exact signed-agent routes enter agent authentication; probes, offline diagnostics and unrelated routes preserve their prior behavior

### Requirement: Self-contained packaged gateway

The actual gateway tarball SHALL retain exactly two regular members: `package/package.json` and `package/dist/index.mjs`. Packed metadata SHALL match an explicitly derived expected manifest, including pnpm's workspace dependency rewriting. The accepted bundle SHALL run its probe, administrative, registration and signed-agent boundaries without workspace files or installed packages. Scratch context SHALL contain only that bundle and the revision-stamped Dockerfile.

#### Scenario: Real package and negative fixtures

- **WHEN** the real package is validated and its accepted bundle runs in isolation
- **THEN** exact metadata and member checks pass and probes work without dependency resolution from the checkout
- **AND** extra, missing, duplicate or linked members and unexpected metadata fail validation, including with Python optimization enabled

#### Scenario: Isolated signed-agent package acceptance

- **WHEN** the accepted bundle receives synthetic signed agent requests
- **THEN** it returns bounded authentication outcomes without adding package members or changing the exact packed metadata contract
