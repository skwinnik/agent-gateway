# Spec Delta

## Purpose

Build and smoke-test a minimal gateway image and publish the same artifact with verified registry identity.

## ADDED Requirements

### Requirement: Minimal gateway

The gateway SHALL run on Node 24 at port 8080. `GET /healthz` SHALL return HTTP 200 with body `ok`; `GET /revision` SHALL return HTTP 200 with the baked lowercase full 40-character Git SHA. Invalid baked revisions SHALL prevent startup; runtime overrides SHALL NOT change it. Other routes SHALL return 404 and termination SHALL be clean.

#### Scenario: Real gateway process

- **WHEN** a gateway process is tested with synthetic valid and invalid revisions
- **THEN** valid builds return the exact endpoint values despite runtime overrides, invalid builds cannot start, unknown routes return 404 and termination succeeds

### Requirement: Repeatable test-first build

Implementation SHALL begin with failing synthetic tests using `vite-plus/test`. Empty runners SHALL bootstrap Node 24 and pnpm 12.23.0, use frozen installation with strict 1440-minute minimum release age without exclusions, and local Vite+. Gateway builds SHALL use `vp pack`; root check, nonzero tests and dependency-ordered build SHALL pass.

#### Scenario: Build validation

- **WHEN** an empty runner executes the build
- **THEN** root commands pass with real tests, while lockfile drift, zero tests or unmet dependency age fail

### Requirement: Reviewed immutable inputs

Third-party packages, actions, tools, builders and base images SHALL use reviewed immutable pins or verified checksums with authoritative age of at least 24 hours before activation. Package integrity SHALL be locked.

#### Scenario: Input selection

- **WHEN** third-party inputs are selected
- **THEN** only reviewed immutable inputs with verified age are activated

### Requirement: Verified Buildx executable

Standalone official Buildx v0.33.0 linux-amd64 SHALL be checksum-verified before execution and invoked through its absolute verified path for create and build, retaining pinned BuildKit; runner Buildx SHALL NOT be used. Missing age evidence or mutable inputs SHALL block use, including bootstrap and cached inputs.

#### Scenario: Builder execution

- **WHEN** create and build execute
- **THEN** both use the checksum-verified standalone executable

### Requirement: Actual package and single image

The actual gateway package tarball SHALL match an explicit member allowlist and expected packed metadata. A fresh minimal scratch context SHALL contain only accepted package output and the Dockerfile. Exactly one linux/amd64 image SHALL be built and smoke-tested for health and baked revision, without extra platforms or attestations.

#### Scenario: Package and image validation

- **WHEN** packaging produces a tarball and image
- **THEN** unexpected members or metadata fail, and the accepted image must pass real endpoint smoke tests

### Requirement: Checks and bound artifact handoff

PRs and every main push SHALL run root check/test/build, package validation and real image smoke without path filters. One original OCI archive SHALL be transferred by exact artifact ID, bound to its SHA-256 checksum, commit SHA and manifest digest through current-run and current-attempt producer outputs. The publisher SHALL verify these bindings before publication.

#### Scenario: Incomplete or substituted artifact

- **WHEN** checks fail or are skipped, or producer outputs are missing, stale or mismatched
- **THEN** publication cannot proceed; a matching artifact from successful checks proceeds unchanged

### Requirement: Archive continuity

The archive checksum SHALL be approved before import and smoke and rechecked before smoke and at handoff. Producer outputs SHALL retain that original checksum.

#### Scenario: Archive substitution

- **WHEN** archive bytes change after approval
- **THEN** smoke or handoff fails

### Requirement: Approved Docker config

Smoke SHALL receive the approved config digest derived from the single OCI manifest and match it before Docker run. A classic local ID equal to that digest SHALL qualify; otherwise Docker image save of the candidate ID SHALL produce a single manifest.json entry whose referenced Config regular-file bytes hash to that digest. Missing, duplicate, ambiguous or mismatched content SHALL fail before run.

#### Scenario: Docker store identity

- **WHEN** a synthetic classic or containerd candidate is checked
- **THEN** matching config bytes permit execution, while mismatched or swapped config bytes prevent execution

### Requirement: Verified execution identity

Smoke SHALL run only the verified local ID with --pull=never and accept container .Image only when equal to that verified ID or approved config digest.

#### Scenario: Container identity

- **WHEN** Docker returns a container
- **THEN** its image identity matches the verified candidate or approved config digest

### Requirement: Fresh main-only publisher

Publication SHALL run only after successful main-push checks in a fresh job without checkout, project execution, package installation, image execution or rebuild. The `dockerhub` environment SHALL be externally verified as main-only before the first push, excluding PR refs. `DOCKERHUB_TOKEN` and `DOCKERHUB_USERNAME` SHALL exist only there with no fallback and SHALL be supplied only to the publish operation.

#### Scenario: External setup or event does not qualify

- **WHEN** environment restrictions are unverified or the event is not a main push
- **THEN** publication cannot proceed, and unverified setup also prevents the first push

### Requirement: Immutable publication tags

Before first push, a Docker Hub administrator SHALL configure and verify immutable tags matching `^sha-[0-9a-f]{40}$`. Listing and concurrency SHALL NOT substitute for server-enforced immutability. Tags SHALL never be overwritten.

#### Scenario: First push prerequisite

- **WHEN** immutable tag configuration has not been verified
- **THEN** the first push remains blocked

### Requirement: Verified publication

Publication SHALL target only `DOCKERHUB_USERNAME/agent-gateway:sha-<full sha>` and verify the registry manifest digest against the producer digest. Same-SHA publication SHALL be serialized; identical existing digests SHALL succeed and conflicts SHALL fail without overwrite. Temporary authentication SHALL be cleaned on every exit. No npm release SHALL occur.

#### Scenario: Registry result

- **WHEN** publication completes or finds an existing tag
- **THEN** only a matching registry digest establishes success; partial or conflicting results remain incomplete

### Requirement: Publication completion

The final ledger section SHALL contain publication tasks only, with explicit later work to build, inspect actual package tarballs and publish selected packages to public npm. External environment setup SHALL remain a distinct prerequisite before the first push. Completion SHALL require first-push live Actions smoke and registry digest verification; local results SHALL NOT complete external tasks.

#### Scenario: Local work is complete

- **WHEN** local validation passes but external setup or live verification is pending
- **THEN** external tasks remain unchecked and publication remains incomplete
