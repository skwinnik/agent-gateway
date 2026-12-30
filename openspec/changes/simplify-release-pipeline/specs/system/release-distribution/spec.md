# Spec Delta

## ADDED Requirements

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

#### Scenario: Canary metadata is delayed

- **WHEN** npm accepts a canary upload and channel update but its new public metadata is delayed
- **THEN** the publisher can complete the verified canary without waiting for the new npm metadata
- **AND** it leaves stable tags and GitHub Releases untouched

## MODIFIED Requirements

### Requirement: Recover partial publications safely

A retry SHALL verify existing artifact identities against the original build and resume missing work. The publisher MUST reject conflicting content for an existing version or commit tag. It MUST report incomplete promotion and MUST NOT announce a stable GitHub Release until it verifies the stable Docker tags and confirms both public npm `latest` targets against the approved build within a bounded wait. A delayed build or retry MUST NOT move a channel back to an older publication.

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

#### Scenario: npm accepts both updates before they are visible

- **WHEN** only one package publicly resolves `latest` to the approved version
- **THEN** the stable announcement remains pending
- **AND** it can proceed once both packages report the approved version, source commit and respective archive integrity and the Docker tags have been verified

#### Scenario: The confirmation deadline expires

- **WHEN** the publisher cannot confirm both public npm targets before the deadline
- **THEN** it reports the unconfirmed packages and fails without creating the Git tag or GitHub Release
- **AND** a retry can confirm the saved build and finish once even after intermediate build artifacts expire

#### Scenario: A visible package conflicts with the approved build

- **WHEN** public npm metadata for the approved version identifies a different source commit or archive integrity
- **THEN** the publisher immediately reports a conflict and withholds stable finalization
