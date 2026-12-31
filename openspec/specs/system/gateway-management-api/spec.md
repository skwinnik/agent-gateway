# system/gateway-management-api Specification

## Purpose

Give dashboard users and external clients the same documented, versioned way to manage the gateway and observe daemon connections.

## Requirements

### Requirement: Cover every dashboard operation through the public API

The gateway SHALL expose every management operation offered in the dashboard through its documented, versioned HTTP API. The dashboard MUST use that API. External clients MUST be able to supply the same inputs, obtain equivalent results and observe the same changes without browser state, private endpoints, a local socket or a gateway CLI process.

#### Scenario: An external client completes onboarding

- **WHEN** a script creates a daemon, delivers the resulting command to the host and monitors the record using only the public API
- **THEN** it can identify the same daemon and observe the same registration outcome as an operator using the dashboard

#### Scenario: A new management action ships

- **WHEN** the dashboard adds a management action or an option to an existing one
- **THEN** the same release exposes and documents the operation and all of those options for external clients
- **AND** the dashboard invokes the documented operation

### Requirement: Publish the management contract

The management listener SHALL serve a machine-readable OpenAPI document at `/api/v1/openapi.json` and an interactive reference at `/docs`. Describe published operations, accepted inputs, success and error responses and event formats. Incompatible changes to v1 MUST use a new API version except for the one-time replacements of the seven daemon agent operations and the Telegram management contract before their first stable releases.

#### Scenario: Discover operations on an installed gateway

- **WHEN** a client fetches the OpenAPI document from a running gateway
- **THEN** it describes daemon creation, listing, lookup, deletion and event streaming under `/api/v1`
- **AND** an operator can use the interactive reference to inspect these operations and execute a list request against that gateway

#### Scenario: Publish the runtime names before the first stable management release

- **WHEN** a client reads the v1 OpenAPI document after this replacement
- **THEN** the seven runtime operations in `system/runtime-management-api` use the new paths, operation names, parameters, payloads and errors without aliases for `/agents`, `/agent-candidates` or `/agent-registry` under a daemon
- **AND** daemon lifecycle operations and events retain their existing paths and schemas

#### Scenario: Replace pre-release Telegram bot settings

- **WHEN** the dashboard and external clients adopt `system/telegram-management-api` in v1
- **THEN** the reference publishes bot accounts, shared checks and assignment summaries under `/api/v1/gateways/telegram/bots` and connection operations, moves, checks and discovery under `/api/v1/agents/{agentId}/telegram/connections`
- **AND** the reference publishes shared directory reads and discovery under `/api/v1/gateways/telegram/directory` without requiring an agent or changing the connection contract
- **AND** the former bot-scoped connection and discovery routes are absent from OpenAPI and return 404 without redirects, aliases or writes
- **AND** the agent records in `system/gateway-agent-api`, conversation audit, other conversation operations and all non-Telegram APIs keep their contracts

#### Scenario: A later incompatible operation changes

- **WHEN** a later change would break a v1 client, including one using the runtime or Telegram operations
- **THEN** that change requires a new API version

### Requirement: Separate management access from daemon access

The gateway SHALL serve the dashboard, reference and public API together without a management login. The management address MUST default to loopback and be configurable independently of the daemon listener. Only the management listener SHALL expose these resources. Daemon credentials and WSS registration remain governed by `system/daemon-connection`.

#### Scenario: The daemon listener accepts remote connections

- **WHEN** the operator binds the WSS listener to all interfaces and leaves management settings at their defaults
- **THEN** management is available only on loopback and requests for management resources on the WSS listener fail
- **AND** a daemon still needs valid credentials to register

#### Scenario: An operator chooses a management address

- **WHEN** the operator explicitly changes the management host and port
- **THEN** a client at the configured address can use the API without credentials
- **AND** the public WSS URL in generated commands remains unchanged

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

### Requirement: Read daemon records by collection or ID

`GET /api/v1/daemons` SHALL return HTTP 200 with a `daemons` array containing every record once. `GET /api/v1/daemons/{daemonId}` SHALL return HTTP 200 with the matching record. Both views MUST expose the same `daemonId`, `name`, `state`, `os` and `version`. State follows `domain/daemon-onboarding`. The OS and version MUST come from the current registration and be null when none is active.

#### Scenario: No daemons exist

- **WHEN** a client lists daemons on a fresh gateway
- **THEN** the result contains an empty array

#### Scenario: A CLI-created host connects and disconnects

- **WHEN** a daemon created through the CLI registers with OS `linux` and version `0.2.3`
- **THEN** both endpoints report the same ID, `online`, `linux` and `0.2.3`
- **AND** after disconnection both report `offline` with null OS and version

### Requirement: Delete a daemon by ID

`DELETE /api/v1/daemons/{daemonId}` SHALL perform the deletion defined in `domain/daemon-onboarding` using only the path ID. Removal of the record, invalidation of its key and outstanding setup token, and the binding loss effects in `domain/gateway-agents` MUST commit atomically. The gateway MUST close all authenticated connections for that ID before returning HTTP 204 with no response body.

#### Scenario: Delete a pending or offline daemon

- **WHEN** a client deletes an existing record with no active registration
- **THEN** the gateway returns HTTP 204, omits the ID from the collection and returns HTTP 404 with `daemon_not_found` on subsequent lookup
- **AND** any previously issued setup token and daemon key remain unusable across gateway restarts

#### Scenario: Delete a daemon during registration

- **WHEN** a client deletes an online daemon with an outstanding replacement token and a second connection authenticated under the same ID
- **THEN** the gateway closes both the registered connection and the connection awaiting registration
- **AND** the old key cannot authenticate, the replacement token cannot enroll a host and a late registration cannot restore the record

#### Scenario: Deletion cannot be committed

- **WHEN** a storage error prevents deletion
- **THEN** the gateway returns HTTP 500 with `internal_error` and leaves the record, credentials, connections, agents and chat permissions unchanged
- **AND** subscribers receive no deletion update

#### Scenario: Retire a host with dependent agents

- **WHEN** a client deletes one of two daemons that have the same display name and local runtime IDs
- **THEN** before the HTTP 204 response, all remaining agents bound to that daemon ID become unavailable and their conversations become permanently read-only
- **AND** the other daemon's agents and chats retain their state and no historical snapshot is removed

### Requirement: Report request failures consistently

The API SHALL use JSON errors with a stable `error.code` and a human-readable `error.message`. Invalid input MUST fail before any mutation. The API MUST distinguish invalid requests, missing records and internal failures.

#### Scenario: A client supplies invalid input

- **WHEN** a request contains malformed JSON, a blank name, a name longer than 128 characters, a control character in the name, a missing or unsupported mode, or a malformed daemon ID
- **THEN** the gateway returns HTTP 400 with `invalid_request` and leaves all records and credentials unchanged

#### Scenario: A deletion request fails the management access checks

- **WHEN** a DELETE request uses a disallowed Host or a foreign browser Origin
- **THEN** the gateway returns HTTP 403 with `forbidden` and leaves the record, credentials and connections unchanged

#### Scenario: A daemon ID is unknown

- **WHEN** a lookup or deletion uses a valid daemon ID that has no record, including a repeated deletion
- **THEN** the gateway returns HTTP 404 with `daemon_not_found`
- **AND** no other record changes and no change is announced

#### Scenario: Storage fails

- **WHEN** the gateway encounters an internal storage failure while processing an API request
- **THEN** the gateway returns HTTP 500 with `internal_error` and omits internal error details

### Requirement: Limit disclosure of enrollment credentials

The API MUST expose the setup token only inside the command in the successful creation response and mark that response `Cache-Control: no-store`. The API MUST exclude commands and tokens from subsequent reads, events, errors and logs. No management response or log SHALL contain daemon keys, credential digests or host-supplied proxy secrets.

#### Scenario: Observe a pending daemon from another client

- **WHEN** one client creates a daemon while another lists, looks up and watches the pending record
- **THEN** only the creating client receives the command
- **AND** no client can retrieve it again by reading the record, even before expiry

### Requirement: Stream current daemon availability

`GET /api/v1/events` SHALL provide Server-Sent Events with media type `text/event-stream`. On every connection the first `daemons` event MUST contain a current snapshot in the same JSON shape as the list response. The gateway MUST send updated snapshots when records or their visible connection details change, regardless of which client initiated the change.

#### Scenario: Follow changes from multiple sources

- **WHEN** a stream is open and records are created through the CLI and API
- **THEN** both appear in the stream without polling
- **AND** registration, disconnect, credential invalidation and re-registration update the affected record under its original ID

#### Scenario: A client deletes a daemon in any connection state

- **WHEN** the gateway commits a deletion while clients are subscribed
- **THEN** each connected subscriber receives an updated `daemons` snapshot without the deleted ID, even if it had no live connection
- **AND** deleting the last record produces an empty `daemons` array

#### Scenario: Reconnect after missing events

- **WHEN** a subscriber reconnects after status changes or a gateway restart
- **THEN** the first snapshot reflects all current records and registrations without requiring an event cursor
- **AND** closing the stream leaves all daemon connections intact
