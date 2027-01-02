# Spec Delta

## ADDED Requirements

### Requirement: Install the bundled runtime with the service

On supported macOS and Linux hosts `setup` SHALL install a complete matching daemon and Pi distribution that remains usable independently of the original package, working directory and npx cache. It MUST verify the installed distribution before treating a running service as up to date. Service definitions and startup MUST contain no model credentials.

#### Scenario: Remove temporary installation files

- **WHEN** the installed service restarts after the operator removes the original package and npx cache
- **THEN** Pi checks and sessions run without fetching software, login prompts or a global Pi installation
- **AND** service registration remains independent of provider configuration

#### Scenario: Upgrade an online installation

- **WHEN** an operator runs setup for a newer distribution against a running older service with unchanged enrollment
- **THEN** the service uses the matching new daemon and Pi with the existing identity and persisted session data
- **AND** rerunning the same setup for a complete healthy installation does not restart the service

#### Scenario: Stage an incomplete distribution

- **WHEN** installation cannot prepare every required runtime file
- **THEN** setup reports a failure without activating a partial release or destroying the last complete installation
