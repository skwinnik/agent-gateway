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

## MODIFIED Requirements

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
