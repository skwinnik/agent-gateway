# Spec Delta

## ADDED Requirements

### Requirement: Require a recorded stable base for publication

Before selecting either channel, the publisher SHALL validate the parent and the merged commit independently. Each MUST have one stable release record, a product version, both app versions and a latest changelog entry with release notes. All five MUST identify the same stable version within that commit. Missing or inconsistent metadata MUST stop publication.

#### Scenario: An ordinary merge lacks a stable base

- **WHEN** an ordinary merge has matching app versions but either commit lacks its release record, product version or changelog entry
- **THEN** selection fails before either registry receives a write

#### Scenario: An apparent first release

- **WHEN** a Release PR supplies version `0.1.0` and the parent has an empty release record
- **THEN** the publisher rejects the merge for publication on both channels

#### Scenario: Inconsistent notes

- **WHEN** either commit records `0.2.1` but its latest changelog entry describes `0.2.0` or contains no notes
- **THEN** the publisher reports inconsistent release metadata and selects neither channel

## MODIFIED Requirements

### Requirement: Reserve stable publication for the Release PR

Only a verified merge of the project's Release PR into `main` SHALL authorize stable publication. Both app versions, the release record and changelog MUST agree. The approved stable version MUST be strictly greater than the parent's stable version under SemVer. The merge MUST use that commit for the entire release and MUST NOT also publish a canary.

#### Scenario: Stable approval

- **WHEN** a maintainer merges the Release PR for `0.3.0` and a later change lands before packaging starts
- **THEN** the stable build uses the Release PR merge commit and version `0.3.0`
- **AND** only the later change is eligible for a new canary

#### Scenario: Inconsistent or unverified release

- **WHEN** an apparent release changes only one version or lacks a matching merged Release PR
- **THEN** publication stops with an error and neither channel advances

#### Scenario: The version does not advance

- **WHEN** the parent records `0.2.1` and a Release PR proposes `0.2.1` or `0.2.0`
- **THEN** the publisher rejects the new release even if both applications agree
- **AND** a retry of the original `0.2.1` release still compares its original merge and parent
