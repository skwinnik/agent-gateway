# technical/gateway-image-delivery Specification

## Purpose

Build and smoke-test a minimal gateway image and publish the same artifact with verified registry identity.

## Requirements

### Requirement: Minimal gateway

The gateway SHALL run on Node 24 at port 8080 with exact public probes and only configured administrative, registration, signed-agent and channel access exceptions. Its baked revision SHALL be immutable and validated at startup; other routes SHALL return 404. Probes SHALL remain unauthenticated at the gateway and termination SHALL be clean.

#### Scenario: Real gateway process

- **WHEN** a gateway process is tested with synthetic valid and invalid revisions
- **THEN** valid builds return the exact endpoint values despite runtime overrides, invalid builds cannot start, unknown routes return 404 and termination succeeds
- **AND** only the explicitly configured exact administrative, registration, signed-agent and channel access routes follow their respective specs, with every protected administrative request verified independently and no expansion when configuration is absent

#### Scenario: Configured registration exception

- **WHEN** the actual accepted package runs with initialized gateway registry storage and a separate configured agent origin
- **THEN** the exact registration POST remains available for that origin, probes retain their existing behavior, and unrelated targets remain 404

#### Scenario: Configured signed-agent exception

- **WHEN** the actual accepted package runs with initialized writable gateway registry storage and a separate configured agent origin
- **THEN** only exact signed tunnel and event request attempts enter agent authentication on that origin; valid fresh proof and a valid WebSocket handshake permit a tunnel under technical/agent-tunnels, while events remain unsupported with no acceptance or receipt

#### Scenario: Configured channel access exception

- **WHEN** the actual accepted package runs with gateway v4 storage and a separate configured channel origin
- **THEN** only the exact adapter access check accepts a current channel bearer, while probes and unrelated targets retain their existing behavior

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

Publication SHALL require successful main-push checks and a fresh job without checkout, application or artifact execution, installation or rebuild. Only trusted `devops/` publisher helpers may run as project code. Before the first push, `dockerhub` SHALL be externally verified as main-only, excluding PRs. `DOCKERHUB_TOKEN` and `DOCKERHUB_USERNAME` SHALL exist only there, without fallback, for the final publish operation alone.

#### Scenario: External setup or event does not qualify

- **WHEN** environment restrictions are unverified or the event is not a main push
- **THEN** publication cannot proceed, and unverified setup also prevents the first push

#### Scenario: Qualified main push

- **WHEN** a successful main push reaches the publisher
- **THEN** only `actions: read` is granted, no application checkout or imports occur, the original image is treated strictly as data and all preceding steps run without publishing credentials
- **AND** neither the trusted-code exception nor pre-merge simulations replace the existing environment restriction or publication completion requirements

### Requirement: Ordinary publisher access

Publication SHALL use ordinary registry pull,push access and support Docker Hub repository auto-creation on the first real image push. Management/admin access, repository precreation, dummy images and server-side immutable tags SHALL NOT be prerequisites.

#### Scenario: Repository not yet created

- **WHEN** an authenticated registry response establishes HTTP 404 with structured `NAME_UNKNOWN` for the intended repository
- **THEN** the checked real artifact may be pushed to its exact SHA tag, allowing Docker Hub to create the repository

### Requirement: Explicit registry state

The publisher SHALL distinguish authenticated HTTP 404 `NAME_UNKNOWN` from a successful empty repository and from unavailable state using status and validated structured data. Authentication, permission, network and other errors, malformed data or ambiguous responses SHALL fail closed without copy. Error text alone SHALL NOT establish absence.

#### Scenario: Existing empty repository

- **WHEN** an authenticated successful response contains a validated repository identity and an empty tag collection
- **THEN** it is classified as existing and empty, separately from an uncreated repository, and permits the checked artifact's exact SHA tag

#### Scenario: Unknown availability

- **WHEN** authentication or permission fails, a network or other registry error occurs, a 404 lacks valid `NAME_UNKNOWN`, or a response has invalid JSON, schema, repository identity, tag entries or digest
- **THEN** publication fails without copy rather than interpreting the result as absence or an empty repository

#### Scenario: Existing repository without the target tag

- **WHEN** a complete validated tag listing contains other tags but not the exact target
- **THEN** only the target tag may be copied, and unrelated tags remain untouched

### Requirement: Serialized exact-target publication

Publishers SHALL serialize across commits for the destination repository without cancelling active publication. The only write target SHALL be `DOCKERHUB_USERNAME/agent-gateway:sha-<full sha>`, using the full lowercase 40-character source SHA. Known conflicting digests SHALL fail without copy; identical existing digests SHALL be handled idempotently without copy.

#### Scenario: Concurrent commits

- **WHEN** publishers for different commits or repeated attempts overlap
- **THEN** the same destination-wide concurrency group serializes them with active cancellation disabled

#### Scenario: Known conflict or identical tag

- **WHEN** the exact target exists
- **THEN** a differing valid digest fails without overwrite, while an identical digest proceeds without copy to the same required success verification

### Requirement: Verified publication

After copy, the target tag's valid registry manifest digest SHALL equal the checked producer digest. Both copied and identical-existing success paths SHALL require credential-free anonymous manifest readback of the exact tag and immutable digest reference with content matching that digest. Anonymous failure or mismatch SHALL prevent success. Consumers SHALL use the verified immutable digest reference. No npm release SHALL occur.

#### Scenario: New image or identical existing image

- **WHEN** copy completes or the exact tag already matches
- **THEN** success requires matching tag identity and anonymous manifest bytes matching the checked digest at both the tag and digest reference; consumers use the digest reference

#### Scenario: Readback fails

- **WHEN** post-copy identity differs or anonymous access is denied, unavailable, malformed or returns mismatched content
- **THEN** publication remains incomplete, even if authenticated access succeeded or the copy already occurred

### Requirement: Publication credentials and output

Anonymous readback SHALL use no publisher credentials, authenticated token, inherited registry configuration or credential helper; an anonymously obtained pull token is permitted. Temporary authentication SHALL be cleaned on every exit. Logs and outputs SHALL NOT expose usernames, secrets or raw registry errors, including through image references or tool diagnostics.

#### Scenario: Success or failure cleanup

- **WHEN** publication succeeds or any step fails
- **THEN** temporary authentication is removed, anonymous checks cannot reuse publisher authentication, and output contains no username, secret or raw registry error

### Requirement: External writer limitation

Documentation SHALL state that serialization coordinates only participating publishers; registry checks and copy are not atomic against external writers. Known conflicts SHALL be rejected and detected readback mismatches SHALL fail, but the workflow SHALL NOT claim absolute overwrite prevention. Server-side immutable tags SHALL remain optional additional protection, and consumption SHALL use immutable digests.

#### Scenario: External write races with publication

- **WHEN** an external writer changes a tag between checks and copy or after readback
- **THEN** detectable mismatches fail verification, and documentation acknowledges the remaining race rather than promising tag immutability

### Requirement: Publication completion

The final ledger section SHALL contain publication tasks only, with explicit later work to build, inspect actual package tarballs and publish selected packages to public npm. External environment setup SHALL remain a distinct prerequisite before the first push. Completion SHALL require first-push live Actions smoke, registry digest verification and anonymous manifest readback; local results SHALL NOT complete external tasks.

#### Scenario: Local work is complete

- **WHEN** local validation passes but external setup or live verification is pending
- **THEN** external tasks remain unchecked and publication remains incomplete

### Requirement: Modular delivery commands

Delivery logic SHALL live in focused, directly testable `devops/` modules, not `scripts/`, embedded shell or inline Python. Workflows SHALL contain only declarative orchestration, pinned actions and single-line command invocations. Adjacent TS tests using `vite-plus/test` SHALL run through root `pnpm test` without live credentials.

#### Scenario: Exercise the same commands as CI

- **WHEN** isolated tests invoke bootstrap, checks, `devops/package.sh`, Buildx, smoke, handoff, publisher intake, registry and cleanup commands with controlled inputs
- **THEN** they test the actual modules rather than extracted workflow text, including failed checksums, malformed packages, swapped archives, wrong image identity, registry errors and cleanup on failure
- **AND** workflow structure retains the event, permission, binding, concurrency and credential boundaries without multiline programs, command chains, heredocs or embedded interpreters

### Requirement: Independent publisher code provenance

Publisher code SHALL come only from a fixed minimal allowlist of regular `devops/` files in the workflow repository at the exact `github.sha`. Its trust anchor SHALL be independent of producer outputs and artifacts. Retrieval SHALL require no new permission or credential. Verified tools and modules SHALL remain separate from untrusted data and import or executable search paths controlled by that data.

#### Scenario: Verify before use

- **WHEN** the fresh job acquires publisher helpers
- **THEN** GitHub Actions resolves only the named self-repository actions at the workflow commit, with explicit single-line calls to regular helper files under the trusted action paths
- **AND** local structural checks reject mutable refs, unlisted actions, substituted paths, links, duplicate keys and unsafe steps; unavailable action resolution stops execution without a fallback

#### Scenario: Separate artifact and trusted inputs

- **WHEN** the producer offers code, a checksum for executable files, an alternative source location or unexpected artifact files
- **THEN** none can select, supply, authenticate, shadow or replace trusted code; intake accepts only the expected regular archive and verifies the current producer bindings and imported identity before the final operation
