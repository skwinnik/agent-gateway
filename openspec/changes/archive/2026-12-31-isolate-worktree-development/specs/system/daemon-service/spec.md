# Spec Delta

## MODIFIED Requirements

### Requirement: Enforce one instance per account and host

The regular CLI and service SHALL allow at most one running daemon for each OS user on a host, including foreground runs. Different users SHALL have independent service identities and local state. Foreground processes launched via `system/worktree-development` SHALL enforce one instance per worktree and daemon identity independently of that limit. Development commands MUST leave OS services untouched.

#### Scenario: Concurrent starts

- **WHEN** the same user attempts `run` while the service is running or `setup` while a foreground daemon is running
- **THEN** the CLI reports the conflict before consuming a token or changing the configuration or service
- **AND** the existing process remains connected

#### Scenario: Two users share a machine

- **WHEN** a second user installs a daemon for a different record
- **THEN** each service can start and stop independently and each reads only its own configuration

#### Scenario: Race two first launches

- **WHEN** two terminals in the same fresh worktree run `pnpm dev:daemon` concurrently
- **THEN** only one process can request automatic provisioning and register and the other reports a conflict without consuming a token or changing saved state
- **AND** after the running process exits a new launch can reuse the same identity

#### Scenario: Run multiple development identities under one account

- **WHEN** an installed service, a default daemon in each of two worktrees and a manual daemon in one worktree run under the same account
- **THEN** each uses independent state and local controls and stopping a development process leaves all other instances running
