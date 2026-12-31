# system/runtime-management-api Specification

## Purpose

Give operators and external clients the same versioned operations for managing runtimes on one connected daemon.

## Requirements

### Requirement: Expose runtime operations through the public management API

The dashboard SHALL use the documented management HTTP API under `/api/v1/daemons/{daemonId}` for every remote operation in `domain/runtime-onboarding`. The published OpenAPI document and interactive reference MUST cover each operation's parameters, inputs, success results and errors. The gateway MUST retain existing management access and origin checks and require no new application login.

#### Scenario: An independent client follows the wizard

- **WHEN** a client reads `/api/v1/openapi.json` and uses the documented operations without a dashboard session or local daemon socket
- **THEN** it can obtain the same choices, configure the same launch, check it and remove it by ID
- **AND** the daemon's WSS listener does not expose those HTTP routes

### Requirement: Read configuration and discover candidates

`GET /runtimes` SHALL return the selected account's configuration revision and a `runtimes` array of summaries with stable `runtimeId` values. `GET /runtime-candidates` SHALL rescan that host. `GET /runtime-registry` SHALL expose the stable catalog with distribution availability for that host. Results MUST keep discovery separate from saved configuration and exclude stored command arguments and environment values.

#### Scenario: Reopen the runtime list after a check

- **WHEN** a client lists runtimes after a page reload or daemon restart
- **THEN** each unchanged runtime with a recorded check includes its last completed status and any safe failure code
- **AND** checking another runtime preserves that status and the configuration revision
- **AND** the daemon omits stale results for edited definitions and never launches programs to populate the list

#### Scenario: Discover on a remote host

- **WHEN** an external client lists runtimes and requests both discovery sources for a Linux daemon from a macOS computer
- **THEN** each request returns HTTP 200 on success and the discovery choices reflect the Linux account, tools and platform
- **AND** the client can identify the exact local or Registry choice to submit for confirmation

### Requirement: Change one reviewed runtime at a time

`POST /runtimes` SHALL add the `runtimeId` supplied in the body. `PUT /runtimes/{runtimeId}` SHALL replace an existing ID. Both writes MUST accept a reviewed local candidate, Registry selection or custom launch and perform the confirmed check. `DELETE /runtimes/{runtimeId}` SHALL remove an existing entry without running it. All three MUST require the reviewed `revision` query parameter and return `runtimeId` and the new revision on success.

#### Scenario: Create, replace and remove

- **WHEN** the client submits a valid new ID and a supported selection that initializes successfully
- **THEN** creation returns HTTP 201 with the ID, check result and revision
- **AND** an explicit successful replacement returns HTTP 200 with the same fields and deletion returns HTTP 200 with the removed ID and revision

#### Scenario: Reject an unintended change

- **WHEN** the client submits a duplicate ID for creation, stale revision or changed discovery selection
- **THEN** the gateway returns HTTP 409 with a distinct error code and the saved definitions are unchanged

### Requirement: Check a configured runtime independently

`POST /runtimes/{runtimeId}/check` SHALL check that saved definition on its daemon using `system/acp-connection`. The request MUST NOT accept launch overrides or change the configuration. The result MUST be scoped to that ID and configuration revision.

#### Scenario: Repeat an existing check

- **WHEN** the client requests a check of a compatible configured runtime
- **THEN** the response is HTTP 200 with `runtimeId`, `revision` and `check`
- **AND** the client can repeat this operation for each listed ID to obtain independent outcomes

### Requirement: Return actionable failures without replay

Failures SHALL provide a stable `error.code` and safe `error.message`. The gateway MUST distinguish malformed input (400), unknown IDs (404), conflicts (409), rejected launches or checks (422), unavailable upstream sources (502), unavailable daemons (503) and deadlines (504). A lost reply after dispatch MUST indicate an uncertain outcome and MUST NOT trigger automatic replay.

#### Scenario: ACP program rejects initialization

- **WHEN** a selected program responds with an incompatible version or an authentication-required error
- **THEN** the client receives HTTP 422 with the specific cause and no raw runtime output
- **AND** a failed addition or replacement leaves the previous configuration unchanged

#### Scenario: Identify unavailable remote access

- **WHEN** the selected host has no active registration or its peer lacks runtime management
- **THEN** the gateway returns HTTP 503 with distinct codes for unavailable and unsupported hosts without sending the operation

#### Scenario: Connection lost after a write was sent

- **WHEN** the host disconnects after dispatch and before the gateway receives the outcome
- **THEN** the client receives an uncertain outcome and can refresh the saved list when the host returns
- **AND** a reconnect never repeats the installation, check or mutation

#### Scenario: Unknown runtime on a known daemon

- **WHEN** a client checks, replaces or removes a missing runtime on an online supported daemon using an otherwise valid request
- **THEN** the gateway returns HTTP 404 with `runtime_not_found` and leaves the other runtimes unchanged

#### Scenario: Reject a canary request

- **WHEN** a client uses a retired host management path or submits `agentId` to create a runtime
- **THEN** the gateway exposes no alias for the retired path and rejects the obsolete field with HTTP 400 on the new path
- **AND** neither request dispatches a launch or mutation

### Requirement: Reconcile agent bindings against confirmed runtime state

The gateway SHALL apply the loss rules in `domain/gateway-agents` for exactly the affected daemon and runtime IDs before returning success for a confirmed removal or a current complete runtime list showing their absence. A failed, incomplete or stale read, a failed check or an uncertain removal MUST NOT establish absence. Reconciliation MUST preserve the runtime response schemas.

#### Scenario: Remove a runtime through the gateway

- **WHEN** a daemon confirms `DELETE /runtimes/{runtimeId}` for the reviewed revision
- **THEN** before the HTTP 200 response, every dependent agent becomes unavailable and its previous chats become read-only
- **AND** other runtimes on that daemon and matching IDs on other daemons are unaffected

#### Scenario: Observe removal through the daemon CLI

- **WHEN** an operator removes a runtime locally and the next successful `runtimes.list` for that daemon omits its ID
- **THEN** the gateway records the loss even if the request came from an external API client
- **AND** subsequent lists, including one showing the ID again, cannot reopen old chats

#### Scenario: Recreate an ID between observations

- **WHEN** a local removal and recreation happen between successful lists and the gateway has never observed the ID missing
- **THEN** the gateway preserves the binding and chat access even if the configuration revision changed

#### Scenario: Lose a removal reply

- **WHEN** the connection drops before a remote removal is confirmed
- **THEN** the gateway retains the prior binding and reports the existing uncertain outcome without replaying the request
- **AND** a later valid list can establish absence

#### Scenario: Ignore a superseded result

- **WHEN** an older list finishes after a later validated binding to a newly added runtime
- **THEN** the older omission cannot make the new binding unavailable
