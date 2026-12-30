# system/agent-management-api Specification

## Purpose

Give the dashboard and external clients the same versioned operations for managing agents on one connected daemon.

## Requirements

### Requirement: Expose agent operations through the public management API

The dashboard SHALL use the documented management HTTP API under `/api/v1/daemons/{daemonId}` for every remote operation in `domain/agent-onboarding`. The published OpenAPI document and interactive reference MUST cover each operation's parameters, inputs, success results and errors. The gateway MUST retain existing management access and origin checks and require no new application login.

#### Scenario: An independent client follows the wizard

- **WHEN** a client reads `/api/v1/openapi.json` and uses the documented operations without a dashboard session or local daemon socket
- **THEN** it can obtain the same choices, configure the same launch, check it and remove it by ID
- **AND** the daemon's WSS listener does not expose those HTTP routes

### Requirement: Read configuration and discover candidates

`GET /agents` SHALL return the selected account's configuration revision and configured agent summaries with stable IDs. `GET /agent-candidates` SHALL rescan that host. `GET /agent-registry` SHALL expose the stable catalog with distribution availability for that host. Results MUST keep discovery separate from saved configuration and exclude stored command arguments and environment values.

#### Scenario: Reopen the agent list after a check

- **WHEN** a client lists agents after a page reload or daemon restart
- **THEN** each unchanged profile with a recorded check includes its last completed status and any safe failure code
- **AND** checking another profile preserves that status and the configuration revision
- **AND** the daemon omits stale results for edited definitions and never launches agents to populate the list

#### Scenario: Discover on a remote host

- **WHEN** an external client lists agents and requests both discovery sources for a Linux daemon from a macOS computer
- **THEN** each request returns HTTP 200 on success and the discovery choices reflect the Linux account, tools and platform
- **AND** the client can identify the exact local or Registry choice to submit for confirmation

### Requirement: Change one reviewed agent at a time

`POST /agents` SHALL add a new ID. `PUT /agents/{agentId}` SHALL replace an existing ID. Both MUST accept a reviewed local candidate, Registry selection or custom launch and perform the confirmed check. `DELETE /agents/{agentId}` SHALL remove an existing entry without running it. All three MUST require the reviewed revision and return the new revision on success.

#### Scenario: Create, replace and remove

- **WHEN** the client submits a valid new ID and a supported selection that initializes successfully
- **THEN** creation returns HTTP 201 with the ID, check result and revision
- **AND** an explicit successful replacement returns HTTP 200 with the same fields and deletion returns HTTP 200 with the removed ID and revision

#### Scenario: Reject an unintended change

- **WHEN** the client submits a duplicate ID for creation, stale revision or changed discovery selection
- **THEN** the gateway returns HTTP 409 with a distinct error code and the saved definitions are unchanged

### Requirement: Check a configured agent independently

`POST /agents/{agentId}/check` SHALL check that saved definition on its daemon using `system/acp-connection`. The request MUST NOT accept launch overrides or change the configuration. The result MUST be scoped to that ID and configuration revision.

#### Scenario: Repeat an existing check

- **WHEN** the client requests a check of a compatible configured agent
- **THEN** the response is HTTP 200 with the ID, revision and compatibility result
- **AND** the client can repeat this operation for each listed ID to obtain independent outcomes

### Requirement: Return actionable failures without replay

Failures SHALL provide a stable `error.code` and safe `error.message`. The gateway MUST distinguish malformed input (400), unknown IDs (404), conflicts (409), rejected launches or checks (422), unavailable upstream sources (502), unavailable daemons (503) and deadlines (504). A lost reply after dispatch MUST indicate an uncertain outcome and MUST NOT trigger automatic replay.

#### Scenario: Agent rejects initialization

- **WHEN** a selected program responds with an incompatible version or an authentication-required error
- **THEN** the client receives HTTP 422 with the specific cause and no raw agent output
- **AND** a failed addition or replacement leaves the previous configuration unchanged

#### Scenario: Identify unavailable remote access

- **WHEN** the selected host has no active registration or its peer lacks agent management
- **THEN** the gateway returns HTTP 503 with distinct codes for unavailable and unsupported hosts without sending the operation

#### Scenario: Connection lost after a write was sent

- **WHEN** the host disconnects after dispatch and before the gateway receives the outcome
- **THEN** the client receives an uncertain outcome and can refresh the saved list when the host returns
- **AND** a reconnect never repeats the installation, check or mutation
