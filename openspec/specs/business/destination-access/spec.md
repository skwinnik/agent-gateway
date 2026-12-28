# business/destination-access Specification

## Purpose

Define which registered agents each chat may use, and keep that decision current across topics, revocation and later regrant without mixing independent conversations.

## Requirements

### Requirement: Explicit per-chat allowlist

Only the administrator SHALL replace a top-level chat's agent allowlist. An empty or missing list SHALL deny all agents; a registered but disabled agent SHALL remain unavailable.

#### Scenario: Replace grants

- **WHEN** the administrator replaces a chat's list with one enabled agent
- **THEN** only that agent is allowed there, and grants formerly on the list cease

#### Scenario: Empty or disabled

- **WHEN** the list is empty or an agent on it is disabled
- **THEN** that agent cannot be used from the chat

### Requirement: Topic inherits one parent

A topic SHALL inherit the current permissions of its original top-level chat in the same channel. A later report SHALL NOT move it to another parent.

#### Scenario: Parent changes access

- **WHEN** an administrator revokes an agent from a parent chat
- **THEN** its topics lose that agent's access as well

#### Scenario: Conflicting parent report

- **WHEN** an adapter reports an existing topic under another parent in its channel or attempts to select a different channel
- **THEN** the report is rejected and the original mapping remains effective; identical opaque topic names in independently authenticated channels remain unrelated

### Requirement: Revocation closes earlier authority

Disabling a channel, removing a chat grant or disabling an agent SHALL stop further use of that authority for active scopes and pending work. A later regrant SHALL require fresh authority and SHALL NOT revive work created under the earlier grant.

#### Scenario: Revoke then regrant

- **WHEN** access is revoked and later restored while work from the first grant is pending
- **THEN** that earlier work remains unauthorized and only new work under the restored grant can qualify

### Requirement: Independent chat decisions

The gateway SHALL decide access for the authenticated channel and originating chat, not from a known agent or topic name alone. An adapter SHALL identify the originating opaque chat but SHALL NOT administer grants.

#### Scenario: Shared agent in separate chats

- **WHEN** two chats are allowed the same agent and one loses its grant
- **THEN** the other chat retains its own grant, while the revoked chat cannot use the agent
