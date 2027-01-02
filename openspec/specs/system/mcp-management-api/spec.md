# system/mcp-management-api Specification

## Purpose

Give the dashboard and external clients the same versioned operations to configure MCP servers, inspect their tools and manage per-agent access without retrieving saved secrets.

## Requirements

### Requirement: Publish shared server resources

Gateway SHALL document and expose `/api/v1/integrations/mcp/servers` and `/{serverId}` beneath it following `system/gateway-management-api`. Reads MUST include stable identity, name, URL, authentication mode, configured header names, credential presence, revision, latest check and catalog status, tool count and agent references. All MCP responses MUST use `Cache-Control: no-store`.

#### Scenario: Manage an entry from an external client

- **WHEN** a client creates a server with POST, lists with GET, reads and edits it by ID with GET and PATCH
- **THEN** creation returns 201, the other operations return 200 and the server ID survives edits and restart
- **AND** the published OpenAPI document describes the operations, options, response fields and failures, including the operations below

#### Scenario: Delete the reviewed server

- **WHEN** a client sends DELETE with the current revision
- **THEN** Gateway atomically removes the server and its dependencies as defined in `domain/mcp-integrations` and returns 204
- **AND** the old ID gives 404 `mcp_server_not_found` even after a new entry with the same name and URL is created

### Requirement: Validate effective authentication and destination

Each create or edit SHALL validate a nonblank name, absolute HTTP(S) URL without user info, query or fragment, a single auth mode and literal headers. `none` generates no header, `bearer` requires a token for Authorization and `custom` requires at least one header. Optional additional headers MUST be validated together with generated fields. Invalid input MUST return 400 `invalid_request` without changes or network traffic.

#### Scenario: Reject invalid or unsupported configuration

- **WHEN** a write specifies OAuth, a local command, unknown fields, missing required values, line breaks, case-insensitive duplicate headers or an override of a generated, routing, framing or MCP transport header
- **THEN** Gateway rejects the entire write and never reflects the supplied values in an error

#### Scenario: Send literal values

- **WHEN** a saved configuration supplies a Bearer token and two distinct extra headers, or custom headers alone
- **THEN** only the configured destination receives the effective fields exactly once, with no interpolation or substitution of host credentials

### Requirement: Protect a single credential set

Gateway MUST encrypt MCP tokens and header values at rest with separately protected key material. Reads, write responses, diagnostics, logs, events, examples, snapshots and daemon traffic MUST exclude secret values. Edits MAY retain unchanged values by omission at the same endpoint. Changing the URL MUST require fresh values for all retained secrets and invalidate the former catalog and access levels.

#### Scenario: Rename or rotate without disclosure

- **WHEN** the client changes just the name, then replaces the token at the same URL
- **THEN** the first edit keeps the credential and the second replaces it for every assignment without requiring a second key record
- **AND** neither response contains the old or new value

#### Scenario: Prevent forwarding to a replacement endpoint

- **WHEN** an edit changes the destination while retaining a header without supplying its value
- **THEN** the write fails before sending credentials or modifying the previous configuration
- **AND** a valid retarget keeps agent links but requires fresh discovery and explicit grants for the new destination

#### Scenario: Fail closed on unavailable secrets

- **WHEN** a check or refresh cannot decrypt a required value
- **THEN** the API returns 503 `mcp_key_unavailable` without a network request or fallback to anonymous access
- **AND** unrelated servers remain available

### Requirement: Check and refresh the saved endpoint

POST `/{serverId}/check` and POST `/{serverId}/refresh` under the server collection SHALL use only the saved configuration. Check MUST report reachability and tool discovery status without replacing a saved catalog. Refresh MUST publish the complete validated list atomically under `domain/mcp-integrations`. GET `/{serverId}/tools` MUST return the saved catalog, its revision and freshness without network access.

#### Scenario: Complete discovery

- **WHEN** a client checks a saved entry, refreshes it and reads its tools
- **THEN** each request succeeds with 200 and the catalog distinguishes never loaded, successfully empty and populated results with exact names, descriptions when supplied and input schemas
- **AND** none of these operations invokes a remote tool or starts a runtime

#### Scenario: Report a failed check or refresh

- **WHEN** a remote returns 401 or 403, discovery fails or the deadline expires
- **THEN** Gateway returns 502 `mcp_auth_failed`, 502 `mcp_unavailable` or 504 `timeout` respectively, with a safe diagnostic and no raw upstream body
- **AND** a partial or obsolete response cannot replace a successful catalog or change any access level

### Requirement: Publish assignments separately from agents

Under `/api/v1/agents/{agentId}/mcp/connections` Gateway SHALL support list (GET), connect (POST), and read, replace access and disconnect by `/{serverId}` (GET, PATCH, DELETE). Each assignment MUST carry agent and server IDs, revisions and explicit per-tool levels from `domain/mcp-integrations`. Server URLs, credentials, wildcards and runtime overrides MUST be rejected in assignment inputs.

#### Scenario: Manage one assignment

- **WHEN** a client connects a server by ID and replaces its selection with `read` set to `allow` and `write` to `ask`
- **THEN** creation returns 201, GET and PATCH return 200, and omitted tools have the same effect as explicit `disabled`
- **AND** DELETE returns 204 and subsequent access to that assignment gives 404 `mcp_connection_not_found`

#### Scenario: Validate the entire selection

- **WHEN** a request contains an unknown level, a duplicate or unknown tool, or credentials
- **THEN** the API returns 400 `invalid_request` and preserves all previous levels
- **AND** missing agents and servers return 404 `agent_not_found` and `mcp_server_not_found` respectively

#### Scenario: Retire an agent

- **WHEN** an agent is deleted under `system/gateway-agent-api`
- **THEN** its assignments and pending MCP access end atomically and server reads no longer list that agent
- **AND** the shared server and every other assignment are preserved

### Requirement: Prevent stale edits and discoveries

Mutations of existing records SHALL require the reviewed revision. Assignment creation and access edits MUST also identify the reviewed server and catalog revision. Concurrent changes to the set of connected agents MUST invalidate a previously reviewed server deletion. A stale revision or duplicate assignment MUST return 409 `mcp_conflict` with no partial changes.

#### Scenario: Race a bulk edit with discovery

- **WHEN** a tool disappears or a new tool is discovered after an operator opens the editor but before saving
- **THEN** the old selection cannot be applied to the changed catalog and the client must reload before saving

#### Scenario: Race a refresh with a configuration change

- **WHEN** a delayed response arrives after the endpoint, credentials or catalog revision has changed
- **THEN** the stale result cannot update current status, tools or assignments
