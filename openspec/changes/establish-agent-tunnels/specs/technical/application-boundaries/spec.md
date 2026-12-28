# Spec Delta

## MODIFIED Requirements

### Requirement: Self-contained packaged gateway

The actual gateway tarball SHALL retain exactly two regular members: `package/package.json` and `package/dist/index.mjs`. Packed metadata SHALL match an explicitly derived expected manifest, including pnpm's workspace dependency rewriting. The accepted bundle SHALL run its probe, administrative, registration, signed-agent and tunnel boundaries without workspace files or installed packages. Scratch context SHALL contain only that bundle and the revision-stamped Dockerfile.

#### Scenario: Real package and negative fixtures

- **WHEN** the real package is validated and its accepted bundle runs in isolation
- **THEN** exact metadata and member checks pass and probes work without dependency resolution from the checkout
- **AND** extra, missing, duplicate or linked members and unexpected metadata fail validation, including with Python optimization enabled

#### Scenario: Isolated signed-agent package acceptance

- **WHEN** the accepted bundle receives synthetic signed agent requests
- **THEN** it accepts valid signed WSS upgrades, completes AHP initialization and ping, rejects invalid proof, and keeps events unsupported, without adding package members or changing the exact packed metadata contract

## ADDED Requirements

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
