# system/release-distribution Specification

## Purpose

Let operators install either application from npm or Docker Hub and identify the same tested build across both registries.

## Requirements

### Requirement: Distribute a matching pair of applications

Each version selected by `system/release-policy` SHALL provide public npm packages `@skwinnik/agent-gateway` and `@skwinnik/agent-gateway-daemon` and public Docker Hub images `gateway` and `daemon` in the configured namespace. Both images MUST support `linux/amd64` and `linux/arm64`. Each image MUST run the same application bundle as its npm package. The workspace root and protocol package MUST stay private.

#### Scenario: Install from a clean environment

- **WHEN** an operator with Node.js 24 and npm runs either package by exact version through `npx`
- **THEN** the CLI runs without a checkout or access to private workspace packages
- **AND** `--help` and `--version` work without credentials or a running service

#### Scenario: Run either image on a supported platform

- **WHEN** an operator selects a published image on either supported architecture
- **THEN** arguments reach the corresponding CLI running as a non-root user and `--version` reports the paired npm version
- **AND** the operator can persist gateway records or daemon identity across replacement using the documented volume for that application

### Requirement: Verify builds before publication

Publication MUST require passing formatting, lint, type, unit, build and packaged application checks on the selected commit. The paired artifacts MUST support enrollment and registration using the existing `system/daemon-connection` contract. Pull request checks MUST run without publication privileges.

#### Scenario: Pull request validation

- **WHEN** a pull request, including a Release PR, runs CI
- **THEN** the checks cannot access registry write credentials or publish packages, images or releases

#### Scenario: A packaged CLI fails

- **WHEN** either packed CLI reports the wrong version, an image fails on a target architecture or the packaged pair fails registration
- **THEN** verification fails before publication and neither channel changes

#### Scenario: Existing installation reconnects

- **WHEN** a gateway candidate is checked against the previous stable daemon on the same supported wire protocol
- **THEN** the daemon can authenticate and register with its saved identity despite the different product versions

### Requirement: Publish distinct stable and canary channels

The publisher SHALL verify the four versioned artifacts before moving channel tags. A stable release MUST expose the exact npm versions, Docker `X.Y.Z` and `X.Y` tags, `latest` in both registries and one public GitHub Release at `vX.Y.Z` with release notes. A canary MUST expose its exact npm versions, Docker `sha-<commit>` tags and `canary` in both registries. Each channel MUST leave the other's tags unchanged.

#### Scenario: Stable patch

- **WHEN** stable version `0.2.3` succeeds
- **THEN** both npm `latest` tags select `0.2.3` and each Docker image's `0.2.3`, `0.2` and `latest` tags select its verified multi-platform image
- **AND** the GitHub Release points to the same commit and no floating Docker `0` tag is created

#### Scenario: Canary before the first stable release

- **WHEN** the first successful publication is a canary
- **THEN** operators can select it explicitly by `canary` or its exact npm version or Docker commit tag
- **AND** it creates no `latest` tag, stable version alias or GitHub Release

### Requirement: Bound npm staging tags

New uploads of either npm package MUST reuse `staging-stable` for stable versions and `staging-canary` for canaries. The publisher MUST leave these technical tags in place and MUST NOT create per-commit staging tags. A staging tag MUST NOT determine release identity, channel order or publication success.

#### Scenario: Several publications share staging tags

- **WHEN** two canaries and a stable pair are uploaded
- **THEN** each package gains at most the two named staging tags
- **AND** each upload leaves the other channel's staging tag and all legacy staging tags unchanged

#### Scenario: Staging points to a different build

- **WHEN** a retry finds its exact npm version with matching source and integrity but the staging tag points elsewhere
- **THEN** the retry reuses that version without republishing it
- **AND** a superseded build leaves the newer release channel in place

### Requirement: Recover partial publications safely

A retry SHALL verify existing artifacts against the original build and resume missing work. The publisher MUST reject conflicting content for an existing version or commit tag. Both channels MUST accept successful npm writes without waiting for public metadata. The publisher MUST report incomplete promotion and withhold the stable GitHub Release until npm tag updates succeed and Docker tags are verified. Delayed runs MUST NOT move a channel back to an older publication.

#### Scenario: Docker Hub fails after npm accepts a package

- **WHEN** a retry finds one matching npm package and missing artifacts
- **THEN** it reuses that package and the original version, completes the missing uploads and verifies the result before promotion

#### Scenario: Existing content differs

- **WHEN** an existing package or image for this version or commit has a different digest from the expected artifact
- **THEN** publication fails with the affected artifact identified and without replacing it or promoting the release

#### Scenario: Promotion stops between registries

- **WHEN** one registry accepts a stable channel update and the other fails
- **THEN** the run reports which tags moved and withholds the public GitHub Release
- **AND** a retry reconciles the remaining tags and finishes the release once

#### Scenario: Older canary finishes last

- **WHEN** a more recent merge has already advanced `canary` and an earlier merge completes
- **THEN** the earlier build remains addressable by its fixed identifiers and the newer channel selection is preserved

#### Scenario: Stable metadata is delayed

- **WHEN** npm accepts both uploads and `latest` updates but still shows an older version for one package
- **THEN** the workflow proceeds with the Git tag and GitHub Release once it verifies the stable Docker tags
- **AND** it does not poll npm or repeat the writes

#### Scenario: Canary metadata is delayed

- **WHEN** npm accepts a canary upload and channel update but its new public metadata is delayed
- **THEN** the publisher can complete the verified canary without waiting for the new npm metadata
- **AND** it leaves stable tags and GitHub Releases untouched

#### Scenario: An existing npm package conflicts with the approved build

- **WHEN** a retry finds the approved version with a different source commit or archive integrity
- **THEN** the publisher reports a conflict before making any registry changes

### Requirement: Ship and verify Pi in the daemon distribution

Every stable and canary daemon package and image SHALL contain the same tested Pi runtime with its dependencies, required assets, licenses and notices. No separate public package, runtime download, checkout, host Pi installation or post-install step may be required. Release verification MUST exercise the installed package and both image architectures against an isolated OpenAI-compatible test endpoint before publishing.

#### Scenario: Exercise the packed daemon offline

- **WHEN** verification installs the exact npm archive with an empty cache, offline mode and install scripts disabled
- **THEN** the CLI can list and initialize Pi without credentials and the packaged pair can complete a streamed turn against the test endpoint with only Gateway settings
- **AND** a missing runtime asset or failed turn blocks publication

#### Scenario: Replace a daemon container

- **WHEN** verification starts the non-root daemon on Linux amd64 and arm64 with a fresh documented volume and later replaces the container using that volume
- **THEN** the bundled runtime can continue the saved conversation under the same identity without a global install or separate Pi mount
- **AND** the daemon volume contains no provider key or additional header values
