# Spec Delta

## MODIFIED Requirements

### Requirement: Resolve only pending permission options

`POST /turns/{turnId}/permissions/{permissionId}` SHALL accept exactly an offered `optionId`. It MUST validate the conversation, active turn, current binding and pending request before applying the choice to the originating runtime request or Gateway MCP call. Only one decision can win per request. HTTP 202 acknowledges acceptance of that decision, without asserting tool success.

#### Scenario: Competing decisions

- **WHEN** one client answers a permission and a second answers the same request
- **THEN** only the first accepted decision reaches the waiting operation and the other receives 409 `permission_conflict`
- **AND** an unoffered option returns 400 `invalid_request` while the request is pending

#### Scenario: Permission expires or is cancelled

- **WHEN** an approval arrives after expiry, cancellation or loss of the original binding
- **THEN** the gateway refuses it and never delivers it to another session or turn

#### Scenario: Approve an MCP call from either surface

- **WHEN** a Telegram reviewer and an operator in Chats answer the same MCP request
- **THEN** the first valid answer applies to the exact invocation under `system/mcp-tool-execution` and consumes the choice across clients
- **AND** a runtime permission with a similar tool title or call ID cannot consume that approval

## ADDED Requirements

### Requirement: Expose pending MCP calls through the existing permission contract

Turn reads and conversation snapshots and events SHALL expose each pending MCP review with its permission ID, expiry, server, tool, safe argument details and exactly `allow_once` and `reject_once` choices. The published contract MUST distinguish these requests from independent runtime permissions. A call whose effect cannot be represented safely for review MUST fail without dispatch.

#### Scenario: Reload during review

- **WHEN** an operator reopens an active thread awaiting MCP review
- **THEN** the same actionable request is visible without raw protocol messages, authentication values or untrusted executable content
- **AND** the existing permission endpoint requires only the offered option ID and no client-supplied arguments

#### Scenario: Revoke before approval

- **WHEN** a tool is disabled while awaiting a decision
- **THEN** the pending action closes, clients receive the updated state and an obsolete answer cannot execute the call
- **AND** independently pending permissions remain actionable until resolved or invalidated
