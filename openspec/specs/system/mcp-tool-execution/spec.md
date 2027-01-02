# system/mcp-tool-execution Specification

## Purpose

Deliver only the MCP tools authorized for a particular conversation and enforce the current agent policy before any remote side effect.

## Requirements

### Requirement: Discover tools through Gateway

Gateway SHALL contact the configured MCP endpoint using Streamable HTTP and the saved credential set under `system/mcp-management-api`. It MUST support JSON and event-stream replies, follow valid `tools/list` pagination to completion within finite time and size limits and reject redirects. It MUST treat returned descriptions, schemas and results as untrusted data.

#### Scenario: Load a paginated catalog

- **WHEN** a server advertises tools across several pages
- **THEN** Gateway obtains all validated tools once with their original names, descriptions and schemas, including an empty final page
- **AND** discovery executes no tool, follows no embedded link and enables no unrelated MCP capability

#### Scenario: Contain malformed or excessive data

- **WHEN** the server redirects, repeats a cursor, duplicates a tool name, returns an invalid schema, reflects a configured secret or exceeds a bound
- **THEN** discovery fails safely without publishing a partial list, exposing credentials or passing a redirect to another destination

### Requirement: Scope names and schemas to an agent session

For each setup under `system/acp-sessions`, Gateway SHALL supply only the current Ask and Allow tools for the bound agent. The catalog MUST preserve input contracts and unambiguously distinguish identically named tools on different servers. A session MUST NOT acquire another session's aliases, credentials or grants.

#### Scenario: Connect two servers with the same tool name

- **WHEN** GitHub and Jira both publish `get_issue` and only Jira publishes an enabled `create_issue`
- **THEN** the runtime can distinguish both lookup tools and the creation tool
- **AND** a call resolves to the original server ID and exact name even if a display label changes

#### Scenario: Share a runtime across agents

- **WHEN** a second agent using the same daemon and runtime has only GitHub lookup access
- **THEN** its session sees only that tool and cannot invoke the first agent's Jira tools by guessing a name or reusing a handle

### Requirement: Authorize at invocation time

Gateway SHALL require an authorized active prompt, the live execution identity from `system/daemon-connection`, the tool offered to that session, a current matching server and catalog entry, valid arguments and the agent's current level from `domain/mcp-integrations`. Gateway MUST enforce the same checks for Pi and external programs. A client-supplied access level, destination or agent identity MUST never authorize a call.

#### Scenario: Use a stale catalog

- **WHEN** an old session requests a disabled, removed, replaced or disconnected tool, or sends arguments outside its advertised schema
- **THEN** the request fails without a remote invocation even if the cached entry originally allowed it

#### Scenario: Execute an allowed call

- **WHEN** a valid Allow call arrives during the authorized prompt
- **THEN** Gateway calls `tools/call` once with the approved tool name, validated arguments and current server credentials
- **AND** only the requesting execution receives the correlated result

#### Scenario: Attempt a call outside a prompt

- **WHEN** a program attempts to execute during initialization, session restoration, history replay, idle time or after Stop
- **THEN** no remote request or permission decision is created

### Requirement: Bind review to the exact invocation

An Ask call SHALL wait for a single valid approval under `system/turn-api` bound to the execution, server configuration, tool definition, access choice and immutable arguments. Gateway MUST revalidate those conditions and the originating route immediately before dispatch. A runtime permission, earlier approval or later policy change MUST NOT count as consent for this pending operation.

#### Scenario: Replace an approval target

- **WHEN** credentials, endpoint, tool definition, effective access, assignment or route change during review
- **THEN** the obsolete choice cannot trigger a request, even if the new level is Allow or the operator restores the old setting
- **AND** an eligible subsequent invocation is evaluated independently

#### Scenario: Deny an invocation

- **WHEN** a reviewer refuses, no valid decision arrives before expiry or the originating prompt is cancelled
- **THEN** no invocation is sent and the pending choice closes on all surfaces
- **AND** a still-running requester receives a bounded failure without credential or reviewer details

### Requirement: Bound effects and report failures honestly

Gateway and daemon SHALL bound concurrent calls, duration and encoded data, cancel outstanding work on loss of authority and distinguish successful results, tool-reported failures and unknown outcomes. Automatic retries of a possibly sent invocation MUST be disabled. Tool results MUST stay out of raw progress, operational logs and approval records.

#### Scenario: Lose a reply after dispatch

- **WHEN** a connection closes or a deadline passes after a call may have reached the server
- **THEN** the operation is reported as uncertain without claiming cancellation undid it
- **AND** a duplicate request, reconnection, replay or recovered session cannot dispatch it again

#### Scenario: Return a tool error safely

- **WHEN** a tool reports failure, the result is unsupported or too large, or a credential appears in returned content
- **THEN** the originating runtime receives a bounded error with no leaked secret, raw transport error or false success
- **AND** a failure of one integration cannot authorize a different server or invalidate another chat
