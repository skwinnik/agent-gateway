# Spec Delta

## MODIFIED Requirements

### Requirement: Create a daemon and return the command once

`POST /api/v1/daemons` SHALL accept a JSON object with a valid `name` and a `mode` of `run` or `setup`. The internal worktree server SHALL accept and document only `run` as defined in `system/worktree-development`. On success the gateway MUST return HTTP 201 with `daemonId`, `name`, `state` set to `pending`, the `command` defined by `domain/daemon-onboarding` and the token's actual expiry as a UTC RFC 3339 `expiresAt` timestamp. Creation and initial token issuance MUST succeed or fail together.

#### Scenario: Request either launch mode

- **WHEN** a client submits a valid name and a supported mode
- **THEN** the response identifies one new record and includes the command for that mode with a single-use token valid for 15 minutes from issuance
- **AND** the same ID is immediately available to the CLI and the read endpoints

#### Scenario: Initial issuance fails

- **WHEN** the gateway cannot commit the initial token and record
- **THEN** creation fails without leaving a partial record, returning a command or announcing a new daemon

#### Scenario: Exercise creation on a worktree gateway

- **WHEN** a client sends a valid `run` request to the internal gateway
- **THEN** the response contains the same manual development command offered by the dashboard for that request and uses `Cache-Control: no-store`
- **AND** the request neither provisions the automatic daemon nor discloses its credentials

#### Scenario: Guard against service installation in a worktree

- **WHEN** a client submits `setup` to the internal foreground-only gateway
- **THEN** the server returns HTTP 400 with `invalid_request` before creating a record, issuing a token or announcing a change
- **AND** its interactive reference describes only `run` for creation

#### Scenario: Keep both launch modes on the distributed gateway

- **WHEN** a client inspects or uses the regular gateway, including `gateway serve --dev` with a local build
- **THEN** its v1 schema and creation operation continue to support both `run` and `setup` with the original response shape
