# Spec Delta

## MODIFIED Requirements

### Requirement: Read transferred canary settings without running programs

The daemon MUST use only the runtime file for external launch definitions and the adjacent `runtime-checks.json` (`~/.agent-gateway/runtime-checks.json` for regular use) for last check results. It MUST accept unchanged canary IDs and definitions under the new top-level key, retain valid check results keyed by ID and definition, and ignore missing, unreadable or stale check data. Reading configuration MUST NOT modify legacy files or start a process.

#### Scenario: An operator transfers settings and results

- **WHEN** an operator copies the private canary files to the new names and changes only the configuration's top-level key to `runtimes`
- **THEN** the next list shows the same IDs and matching check results, including for commands under the previous installation directory
- **AND** a runtime whose definition later changes loses its previous result while other results remain available

#### Scenario: Legacy and current files coexist

- **WHEN** the account has `agents.json` or `agent-checks.json` from a canary build
- **THEN** listing external entries reads only the new files, returns an empty external collection if `runtimes.json` is absent and never merges or rewrites legacy settings
- **AND** an `agents` key inside `runtimes.json` is invalid configuration

#### Scenario: Reuse an ID across worktrees

- **WHEN** two worktrees configure the same runtime ID and only one performs a check
- **THEN** after restart only that daemon shows the check result, even if the other worktree or the user's home contains a matching definition

## ADDED Requirements

### Requirement: Keep the bundled launch independent of editable definitions

The effective list on a Pi-capable daemon SHALL include exactly one read-only `builtin:pi` in addition to the current editable collection. The daemon MUST resolve this identity to its own bundled entry independently of PATH, Registry data and user files. Editable IDs MUST retain their existing syntax. Listing MUST NOT create files, run programs or conceal configuration errors.

#### Scenario: An existing account has a Pi command

- **WHEN** an external `pi` and an executable named `pi` on PATH both exist
- **THEN** the built-in launch runs only the bundled program and the external ID keeps its original definition
- **AND** neither an ACP program's name nor launch arguments can opt it into Gateway credential delivery

#### Scenario: Add an external program to a clean host

- **WHEN** an operator saves and then removes the first external definition
- **THEN** the runtime file contains only the editable collection and Pi remains available throughout
- **AND** a missing runtime file still represents an empty editable collection

#### Scenario: Upgrade in place

- **WHEN** a compatible release changes the physical installation path
- **THEN** Pi retains its logical runtime identity and eligible sessions remain recoverable
- **AND** a check from another build cannot imply current support
