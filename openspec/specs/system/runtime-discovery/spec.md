# system/runtime-discovery Specification

## Purpose

Define which ACP programs a daemon can discover, how a distribution is selected and how the account stores reusable runtimes.

## Requirements

### Requirement: Discover local launch candidates without executing them

A host scan SHALL resolve known executable names and their required ACP arguments for the daemon account. It MUST account for service search paths, distinguish adapters from base CLIs and return absolute executable paths. Scanning MUST work offline without launching candidates, installing software or changing configuration.

#### Scenario: Scan from a service with a minimal PATH

- **WHEN** `hermes-acp` is executable in the account's `~/.local/bin` and `opencode` is in `/opt/homebrew/bin` on macOS
- **THEN** a scan finds both programs, with the `acp` argument for OpenCode, even if those directories are absent from the service PATH
- **AND** a subsequent rescan reflects removed or newly installed executables

#### Scenario: Base CLI present without an adapter

- **WHEN** the scan finds `codex` or `claude` without `codex-acp` or `claude-agent-acp` respectively
- **THEN** it offers the matching Registry entry as an option and never launches the base CLI as an ACP server

### Requirement: Browse the official ACP Registry on demand

The daemon SHALL offer the complete stable ACP Registry v1 catalog independently of installed programs. For each entry it MUST identify the version, available distributions and host support. Browsing MUST fetch only metadata. A selection MUST refer to the reviewed entry and distribution. Changed metadata that affects the launch MUST require renewed review.

#### Scenario: Catalog changes before confirmation

- **WHEN** the selected version, package, arguments, environment or binary target has changed since review
- **THEN** the daemon refuses to substitute the new launch definition or download the replacement
- **AND** the operator can refresh and review it

#### Scenario: Registry unavailable

- **WHEN** the catalog cannot be retrieved or validated
- **THEN** the operator sees a Registry error and can still use local discovery, custom definitions and saved entries independently of the catalog

### Requirement: Run Registry packages with the selected host tool

For a confirmed `npx` or `uvx` selection, the daemon SHALL resolve the requested runner on the host and use a version-specific package reference with the distribution's argument list and environment. It MUST keep the selected package version across checks and MUST NOT silently install a missing runner, change global packages or switch distributions.

#### Scenario: Use a package without a preinstalled program

- **WHEN** an operator selects an npm adapter on a host with `npx` or a Python ACP program on a host with `uvx`
- **THEN** the selected tool can acquire the package for its first check without interaction or a system-wide installation
- **AND** a newer Registry release leaves the saved launch unchanged

#### Scenario: Missing package tool

- **WHEN** a selected distribution needs a runner that is unavailable to the daemon
- **THEN** the wizard identifies the missing tool and leaves other supported choices available

### Requirement: Prepare Registry binaries for the daemon host

A confirmed binary selection SHALL use a compatible OS, architecture and Linux libc target. The daemon MUST confine extraction and execution of the declared command to its private `~/.agent-gateway/runtimes/` installation directory, preserve distribution arguments and environment, and verify any supplied SHA-256 digest before extraction or execution. It MUST disclose a missing digest before confirmation.

#### Scenario: Select a compatible asset

- **WHEN** a macOS arm64 host selects a binary that provides both macOS arm64 and Linux x86_64 builds
- **THEN** the daemon installs the macOS arm64 build under the account's private storage and checks its declared executable
- **AND** subsequent checks use the saved executable without downloading it again

#### Scenario: Unsupported or invalid asset

- **WHEN** a compatible target is absent, a download fails, a digest differs, an archive escapes its directory or the declared command is missing
- **THEN** the daemon reports the failure without executing the asset, activating a partial installation or replacing a working definition

### Requirement: Share an editable configuration per host account

`~/.agent-gateway/runtimes.json` SHALL contain a `runtimes` object keyed by stable runtime IDs with `command`, optional string array `args`, optional string map `env` and optional Registry `source` per entry. A missing file MUST mean an empty collection. Each operation MUST use the latest valid owner-only file. An invalid or unsafe file MUST produce an actionable error without being replaced, used for execution or blocking daemon registration.

#### Scenario: Edit the file while the daemon is running

- **WHEN** the owner adds a valid custom entry directly to the file
- **THEN** the next list and check can use the new ID without a restart or automatic execution on file change

#### Scenario: Recover from invalid configuration

- **WHEN** a file contains invalid JSON, an invalid launch definition or unsafe permissions
- **THEN** the daemon continues its connection to the gateway and reports the configuration error on runtime operations
- **AND** the next operation succeeds after the owner repairs the file

### Requirement: Protect concurrent changes and private launch settings

CLI and dashboard mutations MUST commit atomically against the reviewed configuration revision, preserving other entries and the daemon binding. A stale change MUST fail without overwriting newer edits. Saved environment values, raw arguments and daemon credentials MUST stay out of list and check results, events, errors and logs.

#### Scenario: Two operators edit the same configuration

- **WHEN** one operator edits the file or saves through the CLI while another has a replacement open in the dashboard
- **THEN** the dashboard save detects the stale revision and asks the operator to refresh
- **AND** the newer configuration and the separate enrollment credentials remain intact

#### Scenario: An ACP program echoes a private value

- **WHEN** an ACP program writes a configured environment value to stderr or includes it in an error
- **THEN** the operator receives a diagnostic without the value or raw process output

### Requirement: Read transferred canary settings without running programs

The daemon MUST use only the runtime file for launch definitions and `~/.agent-gateway/runtime-checks.json` for last check results. It MUST accept unchanged canary IDs and definitions under the new top-level key, retain valid check results keyed by ID and definition, and ignore missing, unreadable or stale check data. Reading configuration MUST NOT modify legacy files or start a process.

#### Scenario: An operator transfers settings and results

- **WHEN** an operator copies the private canary files to the new names and changes only the configuration's top-level key to `runtimes`
- **THEN** the next list shows the same IDs and matching check results, including for commands under the previous installation directory
- **AND** a runtime whose definition later changes loses its previous result while other results remain available

#### Scenario: Legacy and current files coexist

- **WHEN** the account has `agents.json` or `agent-checks.json` from a canary build
- **THEN** listing reads only the new files, returns an empty collection if `runtimes.json` is absent and never merges or rewrites legacy settings
- **AND** an `agents` key inside `runtimes.json` is invalid configuration
