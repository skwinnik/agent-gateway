# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Fresh main-only publisher

Publication SHALL require successful main-push checks and a fresh job without checkout, application or artifact execution, installation or rebuild. Only trusted `devops/` publisher helpers may run as project code. Before the first push, `dockerhub` SHALL be externally verified as main-only, excluding PRs. `DOCKERHUB_TOKEN` and `DOCKERHUB_USERNAME` SHALL exist only there, without fallback, for the final publish operation alone.

#### Scenario: External setup or event does not qualify

- **WHEN** environment restrictions are unverified or the event is not a main push
- **THEN** publication cannot proceed, and unverified setup also prevents the first push

#### Scenario: Qualified main push

- **WHEN** a successful main push reaches the publisher
- **THEN** only `actions: read` is granted, no application checkout or imports occur, the original image is treated strictly as data and all preceding steps run without publishing credentials
- **AND** neither the trusted-code exception nor pre-merge simulations replace the existing environment restriction or publication completion requirements
