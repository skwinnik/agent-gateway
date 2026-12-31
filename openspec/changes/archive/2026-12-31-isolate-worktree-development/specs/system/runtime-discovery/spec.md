# Spec Delta

## MODIFIED Requirements

### Requirement: Prepare Registry binaries for the daemon host

A confirmed binary selection SHALL use a compatible OS, architecture and Linux libc target. The daemon MUST confine extraction and execution of the declared command to its private `runtimes/` directory (`~/.agent-gateway/runtimes/` for regular use or the selected development daemon's copy), preserve distribution arguments and environment, and verify any supplied SHA-256 digest before extraction or execution. It MUST disclose a missing digest before confirmation.

#### Scenario: Select a compatible asset

- **WHEN** a macOS arm64 host selects a binary that provides both macOS arm64 and Linux x86_64 builds
- **THEN** the daemon installs the macOS arm64 build under the account's private storage and checks its declared executable
- **AND** subsequent checks use the saved executable without downloading it again

#### Scenario: Unsupported or invalid asset

- **WHEN** a compatible target is absent, a download fails, a digest differs, an archive escapes its directory or the declared command is missing
- **THEN** the daemon reports the failure without executing the asset, activating a partial installation or replacing a working definition

#### Scenario: Install a binary during development

- **WHEN** a developer confirms an installation on a daemon in `system/worktree-development`
- **THEN** the installed executable belongs only to that daemon's private storage and leaves other worktrees and the installed daemon unchanged

### Requirement: Share an editable configuration per host account

Each daemon's private `runtimes.json` SHALL contain a `runtimes` object keyed by stable runtime IDs with `command`, optional string array `args`, optional string map `env` and optional Registry `source` per entry. Use `~/.agent-gateway/` or the daemon's directory in `system/worktree-development`. Each operation MUST read the latest owner-only file or an empty collection if missing. Invalid or unsafe files MUST yield actionable errors without replacement, execution or blocking registration.

#### Scenario: Edit the file while the daemon is running

- **WHEN** the owner adds a valid custom entry directly to the file
- **THEN** the next list and check can use the new ID without a restart or automatic execution on file change

#### Scenario: Recover from invalid configuration

- **WHEN** a file contains invalid JSON, an invalid launch definition or unsafe permissions
- **THEN** the daemon continues its connection to the gateway and reports the configuration error on runtime operations
- **AND** the next operation succeeds after the owner repairs the file

#### Scenario: Configure two development daemons

- **WHEN** a developer changes a runtime through one daemon's dashboard or local runtime CLI
- **THEN** both interfaces read the new definition for that daemon only and a missing development file never falls back to the account's configuration

### Requirement: Read transferred canary settings without running programs

The daemon MUST use only the runtime file for launch definitions and the adjacent `runtime-checks.json` (`~/.agent-gateway/runtime-checks.json` for regular use) for last check results. It MUST accept unchanged canary IDs and definitions under the new top-level key, retain valid check results keyed by ID and definition, and ignore missing, unreadable or stale check data. Reading configuration MUST NOT modify legacy files or start a process.

#### Scenario: An operator transfers settings and results

- **WHEN** an operator copies the private canary files to the new names and changes only the configuration's top-level key to `runtimes`
- **THEN** the next list shows the same IDs and matching check results, including for commands under the previous installation directory
- **AND** a runtime whose definition later changes loses its previous result while other results remain available

#### Scenario: Legacy and current files coexist

- **WHEN** the account has `agents.json` or `agent-checks.json` from a canary build
- **THEN** listing reads only the new files, returns an empty collection if `runtimes.json` is absent and never merges or rewrites legacy settings
- **AND** an `agents` key inside `runtimes.json` is invalid configuration

#### Scenario: Reuse an ID across worktrees

- **WHEN** two worktrees configure the same runtime ID and only one performs a check
- **THEN** after restart only that daemon shows the check result, even if the other worktree or the user's home contains a matching definition
