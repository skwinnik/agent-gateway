# system/conversation-api Specification

## Purpose

Make durable chat history, metadata and simulated Web exchanges available to management clients with the same permissions as the dashboard.

## Requirements

### Requirement: Create conversations for an available agent

`POST /api/v1/conversations` SHALL accept only `agentId` and return HTTP 201 with a new conversation, source `web`, no messages and the snapshot from `domain/agent-chats`. The gateway MUST derive the snapshot from the same committed binding used to authorize creation. Clients MUST NOT choose the source, revision, workspace or initial history.

#### Scenario: Create from a stale selection

- **WHEN** a selected agent has become unavailable
- **THEN** the gateway returns HTTP 409 with `agent_unavailable` and creates no conversation

#### Scenario: Missing agent

- **WHEN** a client requests a new conversation for an unknown or deleted agent ID
- **THEN** the gateway returns HTTP 404 with `agent_not_found`

#### Scenario: Attempt to choose a channel or supply a snapshot

- **WHEN** a client adds a source, snapshot or other extra field to an otherwise valid request
- **THEN** the gateway returns HTTP 400 with `invalid_request` and persists nothing

### Requirement: List conversation summaries

`GET /api/v1/conversations` SHALL return HTTP 200 with a `conversations` array ordered by descending activity with stable tie breaking. It MUST support `archived` (default false), `agentId`, `status` (active or read-only) and `q` (title search) together. Summaries MUST expose conversation and agent IDs, display name, title, source, status, archive and activity timestamps, last-message preview and Web send eligibility.

#### Scenario: Combine a title search with a history filter

- **WHEN** a client filters archived read-only conversations by a deleted agent's ID and a case-insensitive title fragment
- **THEN** the collection contains only matching summaries with the agent's retained name
- **AND** an empty result returns an empty array without a lookup error

### Requirement: Retrieve an audit record

`GET /api/v1/conversations/{conversationId}` SHALL return HTTP 200 with the summary, agent deletion state, creation time, original environment snapshot, message count, read-only reason and ordered messages. Each message MUST include a stable ID, role, text, timestamp and indication of simulated authorship. Read-only reasons MUST distinguish environment change, agent deletion, daemon deletion and runtime deletion.

#### Scenario: Read a completed demo after restart

- **WHEN** a client reopens an archived conversation after the agent has been deleted and the gateway restarted
- **THEN** the original snapshot, ordered messages, timestamps and simulation markers match the saved record
- **AND** the response explains why the client cannot send

### Requirement: Change only organization metadata

`PATCH /api/v1/conversations/{conversationId}` SHALL accept a nonempty subset of `title` and boolean `archived`, returning HTTP 200 with the updated record. It MUST support the organization rules in `domain/agent-chats` without changing authorship, history, agent, snapshot or read-only state. Repeating the same archive choice MUST preserve its effect. No chat deletion or message editing operation SHALL be exposed.

#### Scenario: Archive twice and restore

- **WHEN** the client submits `archived: true` twice, then `archived: false`
- **THEN** both archive requests leave the same archive timestamp and restoration clears it
- **AND** the original activity ordering and message permissions are unchanged

#### Scenario: Try to rewrite history

- **WHEN** a client sends a blank title or attempts to change messages, source, snapshot or read-only reason
- **THEN** the entire patch fails with HTTP 400 and `invalid_request`

### Requirement: Commit only permitted Web exchanges

`POST /api/v1/conversations/{conversationId}/messages` SHALL accept only nonblank user `text`. The gateway MUST check the source, agent state, current environment revision and permanent lock at commit. A successful send MUST return HTTP 201 with the stored user and simulated assistant messages in order. The pair, initial title and activity update MUST commit together.

#### Scenario: Submit to a writable chat

- **WHEN** the first user message is accepted in a Web chat without a manual title
- **THEN** the response includes one user message and one simulated reply
- **AND** a subsequent list reflects the first message's title, latest activity and reply preview

#### Scenario: Send from a stale browser tab

- **WHEN** an environment change or agent deletion commits before an attempted send to its old chat
- **THEN** the gateway returns HTTP 409 with `conversation_read_only` and leaves the title, activity and messages unchanged

#### Scenario: Attempt to write to another source

- **WHEN** a client sends to an otherwise active conversation whose source is not Web
- **THEN** the gateway rejects it with HTTP 409 and `source_read_only` without changing the conversation's channel status

#### Scenario: Fail during a simulated exchange

- **WHEN** the gateway cannot store the assistant response
- **THEN** the user message and metadata changes roll back and the client receives HTTP 500 with `internal_error`

### Requirement: Apply the management contract to chat data

All conversation operations SHALL follow `system/gateway-management-api` for publication, access and safe errors. Invalid payloads or malformed IDs MUST return HTTP 400 with `invalid_request`. Unknown conversation IDs MUST return HTTP 404 with `conversation_not_found`. The gateway MUST keep chat data out of daemon events, application logs and error details.

#### Scenario: Read through the management interface

- **WHEN** a client inspects the interactive reference and calls the documented conversation endpoints
- **THEN** those operations are available on the management listener with responses marked `Cache-Control: no-store`
- **AND** a foreign browser origin receives HTTP 403 before reading or mutating any chat
