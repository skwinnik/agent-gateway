# system/telegram-management-api Specification

## Purpose

Give operators and management API clients the same way to configure Telegram bots and inspect their conversations without disclosing credentials.

## Requirements

### Requirement: Publish bot management operations

Under `/api/v1/gateways/telegram/bots`, the management API SHALL support POST (201), GET (200 with `bots`), GET and PATCH on `/{botId}` (200) and DELETE on `/{botId}` (204). Apply `system/gateway-management-api` publication, listener, access and safe error rules. Responses MUST be non-cacheable. Each bot MUST expose its stable gateway ID, Telegram identity, settings, revision, enabled state, connection status and safe diagnostics.

#### Scenario: Configure from a second client

- **WHEN** a client creates a bot with a token and available default agent ID, then enables it after configuring access
- **THEN** it starts disabled, the dashboard sees the same saved rules and both clients can distinguish disabled, connecting, polling and error states
- **AND** the published contract exposes every setting, including private topic support, group privacy warnings and known steering limitations

#### Scenario: Remove a connection

- **WHEN** deletion succeeds
- **THEN** the bot stops accepting work, its usable credentials are removed and subsequent lookup returns 404 `telegram_bot_not_found`
- **AND** previously stored conversations remain available for review

### Requirement: Verify and protect bot credentials

Creation and token replacement MUST verify the token using Telegram `getMe` before committing. One Telegram bot ID SHALL identify at most one configured connection. A replacement MUST match the original identity. Only the gateway's protected credential storage and requests to Telegram may retain or use the secret. No response, event, diagnostic, log, agent input or daemon message may reveal it.

#### Scenario: Rotate without changing identity

- **WHEN** a valid replacement identifies the same bot
- **THEN** the original gateway ID, settings, pending update position and conversation mappings survive
- **AND** neither token can be retrieved through the API or UI

#### Scenario: Reject invalid or conflicting credentials

- **WHEN** verification rejects a token, cannot reach Telegram, identifies a duplicate bot on create or identifies a different bot on replacement
- **THEN** the API returns 400 `invalid_bot_token`, 503 `telegram_unavailable`, 409 `telegram_bot_exists` or 409 `telegram_identity_mismatch` respectively
- **AND** no partial record, credential change or second poller results

### Requirement: Preserve rule scope and inheritance

Create and edit operations SHALL represent the complete policy in `domain/telegram-gateway`. Use canonical decimal strings for Telegram user, chat and topic IDs, including signed group IDs, and distinguish General from all topics. Reads MUST distinguish inherited values from explicit overrides and empty selections. PATCH MUST check the supplied revision and commit the entire edit atomically.

#### Scenario: Round trip an explicit restriction

- **WHEN** a client sets a group's audience to everyone and a single topic to an empty selected list
- **THEN** a read after restart preserves the denial, the topic's inherited fields and the group's audience
- **AND** resetting only the topic audience to inherit picks up the current group value

#### Scenario: Reject ambiguity and stale edits

- **WHEN** input includes malformed IDs, duplicate scopes, unknown fields or contradictory trigger choices
- **THEN** the request fails with 400 `invalid_request` before mutation
- **AND** a stale revision returns 409 `telegram_bot_changed` and a missing or unavailable newly selected agent returns 404 `agent_not_found` or 409 `agent_unavailable` respectively

#### Scenario: Round trip one approval policy

- **WHEN** a client configures `whoCanApprove` as `everyone`, `author`, `selected` with user IDs or `nobody` and reloads the record
- **THEN** the same mode and any explicit override survive, with everyone limited to the effective audience
- **AND** separate persistent-decision flags are rejected as unknown fields

#### Scenario: Preserve an explicit denial across parent edits

- **WHEN** a topic sets `whoCanApprove` to `nobody` and its parent group later allows everyone to approve
- **THEN** the topic still returns `nobody` as an explicit override and the management API can still resolve pending decisions
- **AND** clearing the override restores the current group policy

### Requirement: Report bot readiness without changing configuration

`POST /api/v1/gateways/telegram/bots/{botId}/check` SHALL return 200 with the checked revision, timestamp and scoped results from `domain/telegram-gateway`. Each result MUST include a stable check ID, status (`ready`, `warning`, `blocked` or `unknown`), explanation and corrective guidance for issues. Checks MUST leave rules, polling position and agent execution untouched.

#### Scenario: Distinguish partial availability

- **WHEN** identity is verified but another webhook exists, one group cannot be inspected and steering support is unobserved
- **THEN** the client can distinguish the blocking webhook conflict from unknown group and steering results
- **AND** a stale result cannot replace findings for a newer revision or connection

### Requirement: Discover one identity through a scoped challenge

Under `/api/v1/gateways/telegram/bots/{botId}/discoveries` POST SHALL accept target kind (user, group or topic) and bot revision, returning 201 with a challenge ID, one-time command and expiry. GET on `/{id}` MUST expose status and the matched candidate without the code. DELETE on `/{id}` MUST cancel a live challenge with 204. Apply a candidate only through an explicit revision-checked configuration update.

#### Scenario: Apply exactly the displayed scope

- **WHEN** a matching command arrives and an operator confirms the displayed identity and settings via PATCH with the challenge ID
- **THEN** the gateway checks the bot, target kind, observed IDs, scope, expiry and revision and consumes the challenge atomically with the rule change
- **AND** an expired, consumed, mismatched or cancelled challenge returns 409 `telegram_discovery_invalid` without changing permissions

#### Scenario: Keep a code single use

- **WHEN** a second sender uses a code after the first valid match
- **THEN** the first candidate remains fixed until confirmed, cancelled or expired
- **AND** reads, history, agent inputs, diagnostic messages and logs contain no command secret

### Requirement: Expose Telegram history alongside the conversation contract

`GET /api/v1/conversations/{conversationId}/telegram` SHALL return 200 with source bot, chat, topic, routing and per-input sender, original Telegram message ID, request ID, disposition, associated turn and message IDs when assigned, and delivery and decision results. The dashboard MUST be able to refresh this data after changes. Keep existing strict conversation, message and stream shapes intact.

#### Scenario: Inspect interleaved users

- **WHEN** a client opens a Telegram conversation with a running request, a queued follow-up and a successful correction
- **THEN** the client can correlate all three authors and dispositions with the existing history or queue and identify the decision source as `telegram` with the acting user's ID or `management` for dashboard and API decisions
- **AND** the response omits ignored inputs, raw updates, callback secrets and credentials

#### Scenario: Inspect another source

- **WHEN** this endpoint is called for a Web or unknown conversation
- **THEN** it returns a scoped 404 without disclosing another conversation's data
