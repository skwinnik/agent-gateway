# system/telegram-management-api Specification

## Purpose

Give operators and management API clients the same way to configure Telegram bots and inspect their conversations without disclosing credentials.

## Requirements

### Requirement: Publish bot management operations

Under `/api/v1/gateways/telegram/bots`, the API SHALL support POST (201), GET (200 with `bots`), GET and PATCH on `/{botId}` (200) and DELETE on `/{botId}` (204). Each account exposes `botId`, verified `identity`, `revision`, polling `status`, safe `diagnostic` and `connectedAgentIds`. Bot accounts MUST omit `enabled`. All Telegram operations MUST follow `system/gateway-management-api` publication, listener, access and safe error rules and return non-cacheable responses.

#### Scenario: Configure from a second client

- **WHEN** a client creates a bot with only a token, then connects an agent through the agent's Telegram collection
- **THEN** the bot starts with `status: "idle"` and empty `connectedAgentIds` and subsequent bot reads include the new ID without embedding connection settings
- **AND** the dashboard and client see the same rules through the agent's connection and distinguish `idle`, `connecting`, `polling` and `error` on the bot
- **AND** the published contract exposes every setting, including private topic support, group privacy warnings and known steering limitations

#### Scenario: Observe connection changes on the bot

- **WHEN** a client enables the first connection through the agent's PATCH operation
- **THEN** the bot reports `connecting` until ordinary polling starts, then `polling` on success or `error` with a safe diagnostic on failure
- **AND** disabling or disconnecting the last enabled connection returns the bot to `idle`
- **AND** successful discovery alone leaves an idle bot at `idle` and never changes connection enablement

#### Scenario: Remove a connection

- **WHEN** a client removes the entire Telegram bot account with DELETE on `/{botId}` under the bot collection
- **THEN** the bot stops accepting work, its connections and usable credentials are removed and subsequent lookup returns 404 `telegram_bot_not_found`
- **AND** previously stored conversations remain available for review

#### Scenario: Reject the former contract

- **WHEN** a client sends `enabled`, `agentId`, `settings`, `connections` or `connectedAgentIds` on bot creation or bot PATCH, even with a valid token
- **THEN** it receives 400 `invalid_request` without changing the token, revision or connections
- **AND** bot POST accepts only `token` and bot PATCH requires exactly the current `revision` and a replacement `token`
- **AND** the published OpenAPI bot schemas omit `enabled` while the agent connection schemas retain it

#### Scenario: Retire the bot-scoped write paths

- **WHEN** a client calls the former `/{botId}/connections`, `/{botId}/discoveries` or `/{botId}/discoveries/{discoveryId}` paths under the bot collection
- **THEN** the API returns 404 `not_found` without forwarding the call or changing any state

### Requirement: Verify and protect bot credentials

Creation and token replacement MUST verify the token using Telegram `getMe` before committing. One Telegram bot ID SHALL identify at most one configured bot account across all agent connections. A replacement MUST match the original identity. Only the gateway's protected credential storage and requests to Telegram may retain or use the secret. No response, event, diagnostic, log, agent input or daemon message may reveal it.

#### Scenario: Rotate without changing identity

- **WHEN** a valid replacement identifies the same bot
- **THEN** the original gateway ID, agent connections, their enabled states and settings, pending update position and conversation mappings survive
- **AND** neither token can be retrieved through the API or UI

#### Scenario: Reject invalid or conflicting credentials

- **WHEN** verification rejects a token, cannot reach Telegram, identifies a duplicate bot on create or identifies a different bot on replacement
- **THEN** the API returns 400 `invalid_bot_token`, 503 `telegram_unavailable`, 409 `telegram_bot_exists` or 409 `telegram_identity_mismatch` respectively
- **AND** no partial record, credential change or second poller results

### Requirement: Preserve rule scope and inheritance

Each connection's `settings` SHALL represent the complete policy in `domain/telegram-gateway` without agent selectors inside settings. Use canonical decimal strings for Telegram user, chat and topic IDs, including signed group IDs, and distinguish General from all topics. Reads MUST distinguish inherited values from explicit overrides and empty selections. PATCH MUST check the supplied revision and commit the entire edit atomically.

#### Scenario: Round trip an explicit restriction

- **WHEN** a client sets a group's audience to everyone and a single topic to an empty selected list
- **THEN** a read after restart preserves the denial, the topic's inherited fields and the group's audience
- **AND** resetting only the topic audience to inherit picks up the current group value

#### Scenario: Reject ambiguity and stale edits

- **WHEN** input includes malformed IDs, duplicate scopes within one connection, nested agent selectors, unknown fields or contradictory trigger choices
- **THEN** the request fails with 400 `invalid_request` before mutation
- **AND** an ordinary edit with a stale revision returns 409 `telegram_bot_changed` and a missing or unavailable newly selected agent returns 404 `agent_not_found` or 409 `agent_unavailable` respectively

#### Scenario: Round trip one approval policy

- **WHEN** a client configures `whoCanApprove` as `everyone`, `author`, `selected` with user IDs or `nobody` and reloads the record
- **THEN** the same mode and any explicit override survive, with everyone limited to the effective audience
- **AND** separate persistent-decision flags are rejected as unknown fields

#### Scenario: Preserve an explicit denial across parent edits

- **WHEN** a topic sets `whoCanApprove` to `nobody` and its parent group later allows everyone to approve
- **THEN** the topic still returns `nobody` as an explicit override and the management API can still resolve pending decisions
- **AND** clearing the override restores the current group policy

### Requirement: Report bot readiness without changing configuration

`POST /api/v1/gateways/telegram/bots/{botId}/check` SHALL report only shared checks. `POST /api/v1/agents/{agentId}/telegram/connections/{botId}/check` MUST include shared checks plus findings for that pair alone. Both return 200 with `revision`, `checkedAt` and `results` as defined below. Checks MUST leave rules, polling position and agent execution untouched.

#### Scenario: Distinguish partial availability

- **WHEN** identity is verified but another webhook exists, one group cannot be inspected and steering support is unobserved
- **THEN** the connection check distinguishes the blocking webhook conflict from unknown group and steering results
- **AND** each result includes a stable check ID, scope, status (`ready`, `warning`, `blocked` or `unknown`), explanation and corrective guidance for issues
- **AND** a check overtaken by a bot revision change returns 409 `telegram_bot_changed` and cannot replace current results

#### Scenario: Inspect two agents sharing a group

- **WHEN** two connections cover different topics in one group and only one agent supports steering
- **THEN** each connection check identifies its own agent and locations without returning findings for the other agent
- **AND** the bot check reports identity, polling and private topic support even with no connections

### Requirement: Discover one identity through a scoped challenge

Under `/api/v1/agents/{agentId}/telegram/connections/{botId}/discoveries`, POST SHALL accept only `kind` (user, group or topic) and bot `revision` for a saved pair. Return 201 with a challenge ID, one-time command and expiry. GET on `/{discoveryId}` MUST return 200 with the pair, status and matched candidate without the code. DELETE on `/{discoveryId}` MUST cancel a live challenge with 204. Only PATCH on the same connection can apply the candidate.

#### Scenario: Apply exactly the displayed scope

- **WHEN** a matching command arrives and an operator submits `revision`, `discoveryId` and `settings` limited to the observed scope on the original connection
- **THEN** the gateway checks the bot, agent, target kind, observed IDs, scope, expiry and revision and consumes the challenge atomically with the rule change
- **AND** an expired, consumed, mismatched or cancelled challenge returns 409 `telegram_discovery_invalid` without changing permissions

#### Scenario: Keep a code single use

- **WHEN** a second sender uses a code after the first valid match
- **THEN** the first candidate remains fixed until confirmed, cancelled or expired
- **AND** reads, history, agent inputs, diagnostic messages and logs contain no command secret

#### Scenario: Reject access through another connection

- **WHEN** a client tries to read or cancel a challenge through a different saved agent or bot
- **THEN** the API returns 409 `telegram_discovery_invalid` without exposing the candidate or cancelling the original challenge

#### Scenario: Reject a discovery applied to another connection

- **WHEN** confirmation targets another pair, changes enablement, includes moves or unrelated edits, or expands a detected topic to All topics
- **THEN** the gateway rejects it with 409 `telegram_discovery_invalid` and grants nothing
- **AND** a valid detection still cannot override a conflicting assignment

### Requirement: Expose Telegram history alongside the conversation contract

`GET /api/v1/conversations/{conversationId}/telegram` SHALL return 200 with source bot, chat, topic, routing and per-input sender, original Telegram message ID, request ID, disposition, associated turn and message IDs when assigned, and delivery and decision results. The dashboard MUST be able to refresh this data after changes. Keep existing strict conversation, message and stream shapes intact.

#### Scenario: Inspect interleaved users

- **WHEN** a client opens a Telegram conversation with a running request, a queued follow-up and a successful correction
- **THEN** the client can correlate all three authors and dispositions with the existing history or queue and identify the decision source as `telegram` with the acting user's ID or `management` for dashboard and API decisions
- **AND** the response omits ignored inputs, raw updates, callback secrets and credentials

#### Scenario: Inspect another source

- **WHEN** this endpoint is called for a Web or unknown conversation
- **THEN** it returns a scoped 404 without disclosing another conversation's data

### Requirement: Read the shared Telegram directory

`GET /api/v1/gateways/telegram/directory` SHALL return 200 with `users` and `groups` arrays. Each user has a `userId`, each group a `chatId` and a `topics` array, and each topic a `topicId` within that group. Entries MUST include the available display `name` or null. Use the same ID strings and General marker as connection settings. Apply the same management access, non-cacheable responses and error rules as for bot operations.

#### Scenario: Start with no saved entries

- **WHEN** a gateway first supports the directory, even with existing connections and chat history
- **THEN** a directory read returns empty arrays without importing identities or changing connection settings
- **AND** subsequent reads return only confirmed directory entries, with no secrets, challenge data, assignments or message content

#### Scenario: Reuse an identity from another client

- **WHEN** a client saves a user and two groups with the same topic number, and another client reads the directory after restart
- **THEN** both clients see one user and two distinct topics under their own groups, independently of the bot used to add them
- **AND** clients can submit the corresponding IDs through existing connection settings without sending directory labels or keys
- **AND** valid IDs absent from the directory remain valid settings and do not create directory entries

### Requirement: Discover an entry without an agent

Under `/api/v1/gateways/telegram/directory/bots/{botId}/discoveries`, POST SHALL accept `revision`, `kind` (user, group or topic) and an optional `chatId` only for topics. Return 201 with the challenge ID, bot, kind, requested scope, revision, state, expiry and one-time command. GET on `/{discoveryId}` MUST return 200 with the challenge and nullable candidate without the command. DELETE on that path MUST cancel a live challenge with 204.

#### Scenario: Inspect a match before saving

- **WHEN** a client starts detection with the current revision of a registered bot without any agent or connection
- **THEN** it receives a private or bot-addressed command valid for five minutes and can read the waiting state with no candidate
- **AND** the first valid match fixes the observed user ID, group ID or group and topic IDs and available names until confirmation, cancellation or expiry
- **AND** no later read, error, diagnostic, log or agent input exposes the command secret

#### Scenario: Reject an invalid scope

- **WHEN** a client supplies an agent, settings, an invalid kind or ID, or a group restriction for a non-topic challenge
- **THEN** the API returns 400 `invalid_request` without starting discovery
- **AND** a missing bot returns 404 `telegram_bot_not_found` and starting at a stale revision returns 409 `telegram_bot_changed`

### Requirement: Confirm only the matched directory entry

POST on `/{discoveryId}/confirm` under the directory discovery collection SHALL accept only the original `revision` and return 200 with the saved entry, including its parent group for a topic. It MUST consume the match and save the observed identity atomically. Directory operations MUST leave bot revisions, connections, permissions, routing and history unchanged. A directory challenge MUST never authorize a connection PATCH.

#### Scenario: Save an entry twice through different bots

- **WHEN** two valid directory discoveries identify the same user ID, chat ID or pair of chat and topic IDs
- **THEN** successful confirmations leave one entry per identity and update available names without erasing a known name when the new observation lacks one
- **AND** saving a topic also saves its parent group, with no implicit user, sibling topic or All topics assignment

#### Scenario: Keep both discovery contracts separate

- **WHEN** a client reads, cancels or confirms a discovery through another bot or the other discovery contract, including use of a directory ID on connection PATCH
- **THEN** the operation returns 409 `telegram_discovery_invalid` without exposing or consuming the original candidate or changing either resource
- **AND** an ordinary connection discovery confirmation updates only the connection under its existing contract

#### Scenario: Refuse stale or repeated confirmation

- **WHEN** a client confirms a waiting, expired, cancelled or consumed directory challenge, one from an obsolete bot revision or a match outside the requested scope
- **THEN** the response is 409 `telegram_discovery_invalid` with no directory or rule change
- **AND** client-supplied names, replacement IDs, moves or settings in confirmation return 400 `invalid_request`
- **AND** competing confirmations of a single match can succeed at most once and a failed storage transaction leaves no partial group, topic or consumed match

### Requirement: Manage Telegram connections under an agent

Under `/api/v1/agents/{agentId}/telegram/connections`, the API SHALL support GET (200 with `connections`) and POST (201). On `/{botId}` it MUST support GET and PATCH (200) and DELETE (204). Each connection record MUST contain `agentId`, `botId`, the shared bot `revision`, connection `enabled` and complete `settings`. POST and PATCH return the saved record. Each successful connection write checks and advances the bot revision once.

#### Scenario: List one agent's connections

- **WHEN** a client lists Developer's connections after Developer and DevOps share one bot and Developer connects to a second
- **THEN** it receives exactly Developer's two records, each matching its individual GET and the revision of its own bot
- **AND** a known agent with no connections returns an empty list
- **AND** no connection read includes another agent's settings or a bot token

#### Scenario: Manage one pair from a script

- **WHEN** a client posts only `botId` and the current bot `revision` to an available agent's collection
- **THEN** the new connection starts disabled with empty grants
- **AND** PATCH requires `revision` and at least one of `enabled` or complete `settings`, preserves omitted fields and accepts either `moves` or `discoveryId` only with settings
- **AND** DELETE on `/{botId}?revision={revision}` takes no body and removes just that connection, leaving the bot, token and other connections intact

#### Scenario: Reject an ambiguous target

- **WHEN** a client supplies a top-level `agentId` in the body, a `botId` on PATCH, a batch of `changes`, an invalid ID or a missing, repeated or malformed write revision
- **THEN** the API returns 400 `invalid_request` without mutation

#### Scenario: Reject a missing or duplicate pair

- **WHEN** a client connects an already connected agent or reads, edits or disconnects a missing pair for an existing bot and agent
- **THEN** the response is 409 `telegram_connection_exists` or 404 `telegram_connection_not_found` respectively
- **AND** a missing bot returns 404 `telegram_bot_not_found`
- **AND** a missing or deleted agent returns 404 `agent_not_found` on collection access and connecting an unavailable agent returns 409 `agent_unavailable`

#### Scenario: Release a retained connection after agent deletion

- **WHEN** a deleted agent's ID remains in a bot's `connectedAgentIds`
- **THEN** the saved pair still permits individual GET, PATCH with only `revision` and `enabled: false`, and revision-checked DELETE
- **AND** attempts to grant access, enable, check or start discovery for the deleted agent return 404 `agent_not_found`
- **AND** agent lookup stays 404 and unavailable agents that still exist retain access to their connections for inspection, disablement and removal

### Requirement: Preview assignments shared across agents

`GET /api/v1/gateways/telegram/bots/{botId}/assignments` SHALL return 200 with `botId`, `revision` and a read-only `assignments` list for that bot. Include the owner ID, scope, connection and private enablement where applicable, and effective audience for each reserved private user, All topics rule and explicit topic. Include disabled and unavailable owners. Omit credentials and full connection policies.

#### Scenario: Review an exception before disconnecting

- **WHEN** Developer covers All topics and disabled DevOps reserves Production for Anna
- **THEN** the summary distinguishes both owners, scopes, states and audiences so a client can show who would receive Production if DevOps disconnects
- **AND** the read changes no grants, assignments or revision

### Requirement: Validate assignments across connections atomically

The API SHALL validate the final set of connections for one bot against `domain/telegram-gateway` in one atomic edit. Conflicting private users, All topics or exact topic assignments MUST return 409 `telegram_assignment_conflict` with the scope and conflicting agent IDs. Every invalid or stale edit MUST leave all connections, revision, credentials, discovery consumption and active work unchanged.

#### Scenario: Move a topic to the receiving agent

- **WHEN** a client patches Reviewer's connection with the current revision, destination settings claiming Production and a `moves` entry naming DevOps as the current owner of that topic
- **THEN** the gateway removes only that claim from DevOps and applies Reviewer's settings together, with no intermediate routing through Developer's All topics rule
- **AND** both reads reflect the same new revision and unrelated source rules remain intact

#### Scenario: Validate each requested move

- **WHEN** a client includes `moves` in a destination PATCH
- **THEN** each entry must identify a distinct claim by `fromAgentId` and `kind` with `userId` for `private`, `chatId` for `all`, or `chatId` and `topicId` for `topic`
- **AND** an empty list, duplicate scope, self-transfer or scope absent from the destination settings returns 400 `invalid_request`
- **AND** a changed revision returns 409 `telegram_bot_changed`, a conflicting owner returns 409 `telegram_assignment_conflict` with the actual owner and an unowned source returns 400 `invalid_request`
- **AND** failure of any move rolls back the entire request, including changes to the destination

#### Scenario: Transfer only a group default

- **WHEN** an agent takes over All topics with a confirmed move and the previous owner has an explicit assignment for General
- **THEN** the previous owner keeps General, its local group defaults and all unrelated grants
- **AND** changing the default alone cannot transfer any explicit topic

#### Scenario: Compete for a private user

- **WHEN** two clients assign the same free private user to different agents using the same revision
- **THEN** exactly one succeeds and the other receives 409 `telegram_bot_changed`
- **AND** retrying the conflicting assignment at the new revision returns 409 `telegram_assignment_conflict` identifying the existing owner

#### Scenario: Distinguish an exception from a collision

- **WHEN** a client assigns General to Reviewer in a group with All topics assigned to Developer
- **THEN** the request succeeds and both assignments survive reload
- **AND** another claim to General or All topics fails even if the existing owner is disabled
