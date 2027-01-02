# Spec Delta

## ADDED Requirements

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
