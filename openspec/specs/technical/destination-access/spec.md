# technical/destination-access Specification

## Purpose

Provide a current, transactional gateway policy decision for channel chats and topics, with immutable authority that later consumers can recheck without reviving revoked work.

## Requirements

### Requirement: Replaceable explicit grants

Only an Access-authorized administrator SHALL replace all grants for one existing top-level chat using `POST /api/admin/chats/grants/replace` with `{channelId,chatId,agentIds}`. Missing grants SHALL mean an empty list. All listed agents SHALL exist and be enabled when saved.

#### Scenario: Atomic replacement

- **WHEN** a valid list replaces a chat's grants
- **THEN** the complete new list becomes effective at commit, old omitted grants cease immediately, and the response is exactly `{channelId,chatId,agentIds}` in stable agent ID order

#### Scenario: Invalid list or agent

- **WHEN** the list contains a duplicate, unknown or disabled agent, exceeds 64 agents per chat or 65,536 grants in total, or storage fails
- **THEN** no part of the replacement takes effect

### Requirement: Opaque parent and topic mapping

An adapter check SHALL name one registered top-level chat or one topic `{id,parentChatId}` with opaque IDs; topic IDs SHALL use the same 1–128 character grammar as chat IDs, and `destination` SHALL equal `parentChatId`. A topic's first accepted check SHALL durably bind it to that parent in the authenticated channel. The mapping SHALL never be reparented or cross channels.

#### Scenario: First and repeated topic report

- **WHEN** an authorized check first reports a topic under a registered parent, then repeats the same pair
- **THEN** the fixed mapping is recorded once and both checks evaluate that parent's current grants

#### Scenario: Stale or conflicting report

- **WHEN** a later report names another parent, another channel or a revoked grant, or topic capacity of 16,384 is full
- **THEN** it cannot create or change mapping, cannot restore access, and returns a bounded denial or conflict

### Requirement: Current access check

For `POST /api/channel/access/check`, the checked body SHALL be exactly `{destination,agentId}` or `{destination,agentId,topic:{id,parentChatId}}`. The gateway SHALL decide using the authenticated enabled channel, registered parent chat, enabled registered agent and current explicit grant in one synchronous policy boundary.

#### Scenario: Allowed check

- **WHEN** all current predicates hold for the channel, chat and agent
- **THEN** the HTTP response is exactly `{allowed:true}` and the gateway policy boundary can mint an immutable internal scope stamp for that channel, destination, agent and current incarnations

#### Scenario: Denied check

- **WHEN** any current predicate fails
- **THEN** the response is `allowed:false` with no scope stamp, regardless of a known ID, provider identity or earlier success

### Requirement: Immutable scope and revocation contract

Every affirmative internal decision SHALL mint a scope stamp bound to the exact channel, top-level chat, optional topic mapping and agent, plus the active channel, grant and agent eligibility incarnations. A later gateway operation SHALL accept that internal stamp only while all bound predicates and incarnations still match. No untrusted request field or cached positive decision SHALL substitute for this recheck.

#### Scenario: Revoke active or pending scope

- **WHEN** the channel is disabled, its bearer is rotated, the grant is removed or replaced, the agent is disabled, or the topic mapping is no longer valid
- **THEN** a scope minted earlier fails its next current-policy recheck, including before any later dispatch, stream emission, callback, routing decision or delivery claim

#### Scenario: Regrant does not resurrect

- **WHEN** the administrator re-enables or regrants the same channel, chat and agent after revocation
- **THEN** earlier scope stamps remain invalid and only a newly minted scope can authorize subsequent work

### Requirement: Isolation and failure semantics

Policy reads and mutations SHALL validate boundary values and SQLite rows; a check SHALL fail closed if storage cannot establish current state. One channel or chat's mutation SHALL NOT alter another's grant or scope incarnation. Commits SHALL precede success replies and failures SHALL follow `technical/durable-process-storage` retirement and reconciliation semantics.

#### Scenario: Independent pairs

- **WHEN** the same agent is granted in two chats or two channels and one grant is replaced
- **THEN** only scopes belonging to the changed pair lose that grant incarnation

#### Scenario: Commit or read failure

- **WHEN** a transaction, row validation or durable commit fails
- **THEN** no positive check or successful mutation is reported, and a fresh validated reopen establishes the effective state before another decision
