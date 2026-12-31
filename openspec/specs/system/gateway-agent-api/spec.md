# system/gateway-agent-api Specification

## Purpose

Provide external clients and the dashboard with a shared HTTP contract for managing gateway agents and their environment bindings.

## Requirements

### Requirement: Publish gateway agent resources

The management listener SHALL document and expose agent operations under `/api/v1/agents` following `system/gateway-management-api`. Reads MUST exclude deleted agents. Each record MUST include `agentId`, `name`, `daemonId`, `runtimeId`, `workspace`, `environmentRevision`, availability, creation and update timestamps, total chat count and the count that would lose write access.

#### Scenario: Inspect the collection and a single record

- **WHEN** a client calls `GET /api/v1/agents` and `GET /api/v1/agents/{agentId}` for a listed ID
- **THEN** both return HTTP 200 with matching records, under `agents` for the collection
- **AND** counts include archived chats and distinguish those already read-only

#### Scenario: Discover the contract

- **WHEN** a client inspects the published OpenAPI document and interactive reference
- **THEN** they describe the gateway agent routes, fields, successes and failures
- **AND** no agent operation is exposed under a daemon or through its WSS listener

### Requirement: Validate an agent binding on creation

`POST /api/v1/agents` SHALL accept exactly `name`, `daemonId`, `runtimeId` and `workspace`. A successful request MUST return HTTP 201 with a stable new ID, revision 1 and available status. A new binding MUST refer to a configured runtime from a successful current list for that daemon. Workspace validation MUST check absolute host path syntax only.

#### Scenario: Create from a configured runtime

- **WHEN** a client sends a valid name, known daemon ID, configured runtime ID and absolute workspace
- **THEN** subsequent reads after restart return the same agent and binding
- **AND** neither configuration secrets nor runtime launch details appear in the agent record

#### Scenario: Reject malformed inputs

- **WHEN** a client provides a malformed ID, blank name, relative workspace or unknown field
- **THEN** the gateway returns HTTP 400 with `invalid_request` before any write

#### Scenario: Select a missing record

- **WHEN** a well-formed selection refers to a missing daemon or runtime
- **THEN** the gateway returns HTTP 404 with `daemon_not_found` or `runtime_not_found` respectively and creates no agent

#### Scenario: Select an unreachable or unsupported host

- **WHEN** the current registration is unavailable or lacks runtime management
- **THEN** the gateway returns HTTP 503 with the corresponding code from `system/runtime-management-api` and creates no agent

### Requirement: Update one agent atomically

`PATCH /api/v1/agents/{agentId}` SHALL accept a name, a complete environment (`daemonId`, `runtimeId`, `workspace`) or both, and return HTTP 200 with the result. A changed environment or explicit repair MUST pass binding validation, advance `environmentRevision` once and commit with all chat effects in `domain/gateway-agents`. Clients MUST NOT set availability or revision.

#### Scenario: Rename without contacting the host

- **WHEN** a client submits only a valid name for an unavailable agent
- **THEN** the name changes without runtime access, revision change or repair of the binding

#### Scenario: Replace multiple fields

- **WHEN** a client changes the daemon, runtime and workspace together
- **THEN** the revision advances by one and the response reflects the new environment and updated counts
- **AND** submitting the same settings again on the available agent leaves its revision unchanged

#### Scenario: Repair using a recreated runtime

- **WHEN** the client explicitly submits the complete validated environment for an unavailable agent with a recreated runtime ID
- **THEN** the response reports the agent available at a new revision and previous chats remain locked

#### Scenario: Reject a partial save

- **WHEN** validation of the replacement fails or a write fails while closing chats
- **THEN** no part of the requested edit takes effect
- **AND** a storage failure returns HTTP 500 with `internal_error` and no private details

### Requirement: Retire an agent by ID

`DELETE /api/v1/agents/{agentId}` SHALL commit the effects defined by `domain/gateway-agents` together and return HTTP 204 with no body. A well-formed missing or deleted agent ID MUST return HTTP 404 with `agent_not_found` for direct lookup, edit or deletion.

#### Scenario: Remove one of two agents sharing a runtime

- **WHEN** the client deletes one agent and repeats the operation
- **THEN** the first request succeeds, the second returns HTTP 404 and the other agent is unchanged
- **AND** the conversation API still identifies the retired agent by its ID and last name

#### Scenario: Deletion fails

- **WHEN** the gateway cannot commit the deletion
- **THEN** it returns HTTP 500 with `internal_error` and preserves the agent and prior chat permissions
