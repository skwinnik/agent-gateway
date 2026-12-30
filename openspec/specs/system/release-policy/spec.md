# system/release-policy Specification

## Purpose

Define which changes contributors can merge and how maintainers approve a single product version for the gateway and daemon.

## Requirements

### Requirement: Check staged files and commit messages locally

A normal workspace install in a fresh Git clone SHALL activate staged formatting and lint checks and Conventional Commit validation. A failing check MUST block the commit and identify what to correct. A message MUST have an allowed type, optional scope, optional breaking marker and nonempty description.

#### Scenario: Malformed message

- **WHEN** a contributor commits clean staged files with the message `update daemon`
- **THEN** the commit fails with a message describing the expected format

#### Scenario: Staged code fails a check

- **WHEN** a staged file has a lint failure and the commit message is valid
- **THEN** the commit fails without including unrelated unstaged edits

#### Scenario: Supported messages

- **WHEN** staged checks pass and the message is `fix: retry registration`, `feat(gateway): add routes` or `feat(protocol)!: replace a message`
- **THEN** the local checks allow the commit

### Requirement: Preserve the reviewed change in main

Each PR to `main` SHALL require a passing Conventional Commit title check and passing project checks. Squash merge SHALL use the validated title as the subject of one commit. A breaking change declared in a footer MUST survive in the merged message or be expressed by `!` in the title.

#### Scenario: A local hook was bypassed

- **WHEN** a PR title is invalid on creation or after an edit
- **THEN** the required check fails even if the commits on the branch passed local checks
- **AND** correcting the title triggers a new check

#### Scenario: Several commits describe one feature

- **WHEN** a PR titled `feat(gateway): add routes` with several intermediate commits passes the checks and is merged
- **THEN** one feature commit on `main` contributes to the release history

### Requirement: Propose one stable product version

The project SHALL maintain at most one open Release PR with one changelog and the same proposed SemVer for both applications. Use the highest applicable change since the preceding stable release. `fix`, `perf` and `revert` trigger a patch, `feat` a minor. A breaking `!` or `BREAKING CHANGE:` footer takes precedence, triggering a minor before 1.0 and a major thereafter. The transition to 1.0.0 MUST be explicit.

#### Scenario: A change touches only the gateway

- **WHEN** the current release is `0.2.0` and a gateway fix merges
- **THEN** a Release PR proposes `0.2.1` for both applications
- **AND** a later feature updates that same PR to `0.3.0` with both changes in the changelog

#### Scenario: Maintenance changes alone

- **WHEN** only nonbreaking `build`, `chore`, `ci`, `docs`, `refactor`, `style` or `test` commits have landed
- **THEN** those commits alone do not request a stable release

#### Scenario: Breaking change before 1.0

- **WHEN** the current version is `0.3.2` and a breaking refactor merges
- **THEN** the proposed release is `0.4.0` unless a maintainer explicitly requests the transition to `1.0.0`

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

### Requirement: Publish a canary for each ordinary merge

Every verified merge to `main` outside the Release PR SHALL produce one shared prerelease version for `system/release-distribution`. Use the next patch of the committed stable base and a unique numeric suffix in `X.Y.Z-canary.N`. Repeating a publication MUST reuse its version. Canary builds MUST leave the committed versions, stable changelog and GitHub Releases untouched.

#### Scenario: Two merges while a Release PR is open

- **WHEN** the committed version is `0.2.0`, a Release PR proposes `0.3.0` and two ordinary PRs merge
- **THEN** each merge produces a distinct `0.2.1-canary.N` pair from its own commit
- **AND** retrying the first publication uses the first pair's version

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
