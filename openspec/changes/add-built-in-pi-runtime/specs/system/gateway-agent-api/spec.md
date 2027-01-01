# Spec Delta

## MODIFIED Requirements

### Requirement: Publish gateway agent resources

The management listener SHALL document and expose agent operations under `/api/v1/agents` following `system/gateway-management-api`. Reads MUST exclude deleted agents. Each record MUST include `agentId`, `name`, `daemonId`, `runtimeId`, `workspace`, `environmentRevision`, configured `instructions` and Pi `modelSelection` when present, availability, creation and update timestamps, total chat count and the count that would lose write access.

#### Scenario: Inspect the collection and a single record

- **WHEN** a client calls `GET /api/v1/agents` and `GET /api/v1/agents/{agentId}` for a listed ID
- **THEN** both return HTTP 200 with matching records, under `agents` for the collection
- **AND** counts include archived chats and distinguish those already read-only

#### Scenario: Discover the contract

- **WHEN** a client inspects the published OpenAPI document and interactive reference
- **THEN** they describe the gateway agent routes, fields, successes and failures
- **AND** no agent operation is exposed under a daemon or through its WSS listener

#### Scenario: Inspect Pi settings

- **WHEN** a client reads an agent using Pi
- **THEN** its model selection contains only `providerId`, `keyId` and `model` and its instructions contain only text and mode when configured
- **AND** neither keys nor header values appear in either agent response

### Requirement: Validate an agent binding on creation

`POST /api/v1/agents` SHALL accept `name`, `daemonId`, `runtimeId`, optional `instructions` and either a required external `workspace` or a built-in Pi `modelSelection`. A successful request MUST return HTTP 201 with a stable new ID, revision 1 and available status. A new binding MUST refer to a runtime in that daemon's current successful list. External workspace validation MUST check absolute path syntax only. Pi MUST get a managed absolute path.

#### Scenario: Create from a configured runtime

- **WHEN** a client sends a valid name, known daemon ID, configured external runtime ID and absolute workspace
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

#### Scenario: Select a model for Pi

- **WHEN** a client submits a built-in Pi binding with a provider, its named key, a nonblank model ID and no workspace
- **THEN** Gateway validates the references and returns a stable managed workspace without accessing the host filesystem
- **AND** a provider configured without key authentication accepts only a null `keyId`

#### Scenario: Reject mismatched model settings

- **WHEN** a client supplies Pi settings for an external runtime, a foreign key ID, an incomplete model selection or a manual workspace for Pi
- **THEN** the gateway rejects the input with HTTP 400 before writing an agent or sending credentials

### Requirement: Update one agent atomically

`PATCH /api/v1/agents/{agentId}` SHALL accept a nonempty combination of name, instructions, Pi model selection and complete environment (daemon, runtime and external workspace where applicable), and return HTTP 200 with the result. A changed environment or explicit repair MUST pass binding validation, advance `environmentRevision` once and commit with all chat effects in `domain/gateway-agents`. Clients MUST NOT set availability or revision.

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

#### Scenario: Change assistant settings alone

- **WHEN** a client updates instructions or Pi model selection without moving the agent
- **THEN** Gateway applies the same validation as on creation and preserves the environment revision, active turns and write access
- **AND** an omitted field remains unchanged while explicit null instructions clear them

#### Scenario: Rebind to an external runtime

- **WHEN** a Pi agent moves to an external program with a valid workspace
- **THEN** the edit clears the Pi selection in the same commit and applies the existing environment change rules

## ADDED Requirements

### Requirement: Validate agent instructions

Gateway SHALL accept optional `instructions` on any agent as a nonblank multiline `text` and a `mode` of `append` or `replace`. Absence or null on creation MUST produce no instructions. Context fallback MUST be derived from ACP support. Invalid text, unknown modes and an explicitly unsupported Replace on a known Append-only program MUST fail validation without silently changing the mode.

#### Scenario: Configure a legacy ACP program

- **WHEN** the current check reports no system prompt capability and the operator saves instructions with the default Append preference
- **THEN** the agent retains its text for context delivery and the client need not select a third mode
