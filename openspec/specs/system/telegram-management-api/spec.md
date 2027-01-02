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

Creation and token replacement MUST verify the token using Telegram `getMe` before committing. One Telegram bot ID SHALL identify at most one configured bot account across all agent connections. A replacement MUST match the original identity. Only unlinked accounts accept manual token PATCH. Only the gateway's protected credential storage and requests to Telegram may retain or use the secret. No response, event, diagnostic, log, agent input or daemon message may reveal it.

#### Scenario: Rotate without changing identity

- **WHEN** a valid replacement identifies the same bot
- **THEN** the original gateway ID, agent connections, their enabled states and settings, pending update position and conversation mappings survive
- **AND** neither token can be retrieved through the API or UI

#### Scenario: Reject invalid or conflicting credentials

- **WHEN** verification rejects a token, cannot reach Telegram, identifies a duplicate bot on create or identifies a different bot on replacement
- **THEN** the API returns 400 `invalid_bot_token`, 503 `telegram_unavailable`, 409 `telegram_bot_exists` or 409 `telegram_identity_mismatch` respectively
- **AND** no partial record, credential change or second poller results

#### Scenario: Reject manual replacement while linked

- **WHEN** a client PATCHes `/bots/{botId}` with a current revision and a token for a linked account
- **THEN** the gateway returns 409 `telegram_bot_managed` before using the submitted token, including when the account manages other bots or the parent is disabled or unavailable
- **AND** no credential, revision, connection, reader or parent link changes

#### Scenario: Restore manual replacement after unlinking

- **WHEN** a bot has no parent, including a root manager or a direct child after its manager is removed
- **THEN** a verified token for the same bot and current revision succeeds through the existing PATCH with 200
- **AND** any children it manages remain linked to it

### Requirement: Publish managed bot operations alongside the existing v1 API

Every management action and status below SHALL be available to external clients and the dashboard through the same documented, non-cacheable HTTP operations under `/api/v1/gateways/telegram`. Apply `system/gateway-management-api` and the existing credential protections. Keep the existing bot, connection, discovery and readiness schemas and routes unchanged.

#### Scenario: Complete setup with a script

- **WHEN** a client follows the published OpenAPI operations to register a manager by token, enable its role, create a request and present its link to a Telegram user
- **THEN** after that user confirms creation in Telegram, a second client can read and confirm the request, connect the returned bot, configure access and enable the connection using only the public API
- **AND** the clients need no dashboard state, agent command, public callback or access to the bot's token
- **AND** the same API supports cancellation, role changes, explicit token rotation and local removal

#### Scenario: Preserve the previous client contract

- **WHEN** an existing client lists bots after a managed registration
- **THEN** the new bot appears as an ordinary account with the existing strict fields
- **AND** bot POST still accepts only `token`, PATCH for a bot without a parent still requires exactly `revision` and `token`, and the retired routes stay absent
- **AND** unsupported fields, malformed IDs and invalid bodies on new operations return 400 `invalid_request` without side effects

#### Scenario: Omit manual recovery from the first Managed Bots release

- **WHEN** a client reads the v1 OpenAPI document
- **THEN** the only managed credential operation is `POST /bots/{botId}/rotate-token` under the Telegram prefix
- **AND** the paths, operations, examples and schemas omit `recover-token`, `recoverManagedToken`, `recoveryRequired` and `telegram_recovery_required`
- **AND** the reference describes 409 for a token PATCH on a linked account and 503 for an uncertain rotation

#### Scenario: Reject the development recovery path

- **WHEN** a client sends POST to `/api/v1/gateways/telegram/bots/{botId}/recover-token`
- **THEN** the gateway returns 404 `not_found` without aliasing, redirecting, contacting Telegram or changing state

### Requirement: Inspect and change bot management mode

`GET /bot-management` SHALL return 200 with an `accounts` array. Each entry contains `botId`, `revision`, boolean `managerMode`, management `status` (off, connecting, ready or error), nullable safe `diagnostic`, live `requestIds` and nullable `managedBy`. `PATCH /bots/{botId}/management-mode` SHALL accept only `revision` and boolean `managerMode` and return the updated entry (200).

#### Scenario: Inspect a managed relationship without the dashboard

- **WHEN** another client inspects a registered managed bot
- **THEN** its `managedBy` contains the local `managerBotId`, last `reportedUserId` and boolean `userChanged` for the warning in `system/telegram-delivery`
- **AND** after a changed user is reported, the warning persists across restart until the operator explicitly enables a connection at the new revision or the local relationship is removed
- **AND** the management summary includes accounts with no manager relationship, with `managedBy` set to null
- **AND** neither the summary nor a management-mode response includes a recovery field, even after an uncertain rotation

#### Scenario: Change the role deliberately

- **WHEN** the operator enables management on a registered bot at its current revision
- **THEN** the gateway requests only the corresponding Telegram capability if needed, verifies the same bot and mode, and advances the shared revision once on a successful change
- **AND** management readiness is reported independently of the bot's ordinary polling status
- **AND** an identical verified setting succeeds without another revision change

#### Scenario: Fail to establish a working manager

- **WHEN** a role write cannot verify Telegram's result
- **THEN** the API reports 503 `telegram_unavailable` for an inconclusive remote result or 409 `telegram_manager_unavailable` for a verified lack of capability
- **AND** the gateway does not advertise an unverified manager as ready and a repeated explicit mode write can reconcile the actual setting
- **AND** missing accounts return 404 `telegram_bot_not_found` and stale writes return 409 `telegram_bot_changed` before a remote mutation

#### Scenario: Disable or remove a manager

- **WHEN** a manager is disabled or removed locally
- **THEN** all its live requests become unusable and clients cannot request new registrations or credentials through it
- **AND** disabling retains the registered associations for explicit re-enablement, while deletion clears the local associations and leaves the surviving accounts usable by token
- **AND** deleting an account never revokes or deletes another account in Telegram

### Requirement: Issue and observe a scoped creation request

Under `/bots/{botId}/managed-bot-requests`, POST SHALL accept only the manager's `revision`, `name` and `username` and return 201 with a five-minute request and `creationUrl`. GET on `/{requestId}` SHALL return 200 with the request. DELETE there SHALL cancel a live request with 204. Bind each request to the manager, its revision and the intended username. These operations MUST leave bot credentials and agent access unchanged.

#### Scenario: Open a creation link

- **WHEN** a ready manager receives a request with a name of 1–64 characters and a 5–32 character username of ASCII letters, digits or underscores ending in `bot` case-insensitively
- **THEN** the response includes `requestId`, `botId`, `revision`, `name`, `username`, UTC `expiresAt`, `state` set to `waiting`, null `candidate` and null `registeredBotId`
- **AND** the HTTPS link targets Telegram's new bot form with the verified manager username, requested username and encoded name, without any gateway identifiers or credentials
- **AND** another live request for that username under the same manager returns 409 `telegram_managed_request_conflict`

#### Scenario: Request creation from an unavailable manager

- **WHEN** a client starts a request with an unknown account, an obsolete revision or a manager that is off or unavailable
- **THEN** the API returns 404 `telegram_bot_not_found`, 409 `telegram_bot_changed` or 409 `telegram_manager_unavailable` respectively, without issuing a link

#### Scenario: Read a match from another client

- **WHEN** the selected manager observes a qualifying event under `system/telegram-delivery`
- **THEN** the request reads as `matched` with the observed `telegramBotId`, `username`, `creatorUserId` and available display names in `candidate`
- **AND** Telegram IDs are positive decimal strings and gateway resource IDs are UUIDs
- **AND** reads exclude the creation URL, raw updates and secrets

#### Scenario: End a request without registration

- **WHEN** the request is cancelled, reaches its expiry before confirmation or loses the manager revision
- **THEN** its state becomes `cancelled`, `expired` or `invalidated` respectively, with no candidate or registered account
- **AND** attempts to cancel a terminal request or confirm it at a current manager revision return 409 `telegram_managed_request_invalid`
- **AND** an unknown request or one accessed through another existing manager returns 404 `telegram_managed_request_not_found` without disclosure

### Requirement: Confirm exactly one observed bot

POST on `/bots/{botId}/managed-bot-requests/{requestId}/confirm` SHALL accept only the original `revision`, reviewed `telegramBotId` and `creatorUserId`. Require an unexpired match, the same ready manager and unchanged candidate. Verify the manager-supplied token against the observed bot before committing registration, manager association and request consumption together. Return the new bot account (201).

#### Scenario: Register once

- **WHEN** two clients try to confirm the same match
- **THEN** at most one succeeds and the new account has revision 1, status `idle` and empty `connectedAgentIds`
- **AND** a subsequent request read reports `confirmed` and its `registeredBotId`, allowing recovery after a lost response
- **AND** no manager revision, connection, directory entry or permission changes

#### Scenario: Reject substitution or invalidation during verification

- **WHEN** a client supplies a different bot or creator, a request has no live match, or cancellation or expiry wins while verification is pending
- **THEN** confirmation returns 409 `telegram_managed_request_invalid` without registering or replacing any bot
- **AND** an obsolete manager revision returns 409 `telegram_bot_changed`, a missing manager returns 404 `telegram_bot_not_found` and a manager without verified capability returns 409 `telegram_manager_unavailable`

#### Scenario: Reject an unusable credential

- **WHEN** the fetched identity differs from the match, the account already exists, or Telegram or protected storage fails
- **THEN** the API reports the applicable existing identity, duplicate, validation, availability or storage error without exposing any token
- **AND** no partial account, consumed confirmation or second reader results and a still-valid match can be retried

### Requirement: Rotate a managed credential

POST on `/bots/{botId}/rotate-token` SHALL accept only the managed account's `revision` and `managerRevision` and return the verified account (200) after revoking the current token and installing the new one. Rotation MUST use the stored relationship, protect credentials and preserve same-bot continuity under **Verify and protect bot credentials**. Only an explicit request can trigger revocation.

#### Scenario: Rotate once through the correct manager

- **WHEN** a client rotates a linked bot at current revisions
- **THEN** the gateway uses its verified immediate manager to call `replaceManagedBotToken` exactly once for that child
- **AND** 200 requires Telegram's new token, successful same-bot verification and a committed replacement
- **AND** only that bot's credential changes, its revision advances once and its manager and siblings keep their revisions
- **AND** either stale revision returns 409 `telegram_bot_changed` and a competing operation cannot revoke another token, including when a client repeats the original request after success
- **AND** an unlinked bot or unavailable manager returns 409 `telegram_manager_unavailable` without calling a replacement method

#### Scenario: Recover an uncertain remote result

- **WHEN** the gateway cannot establish whether revocation succeeded or cannot commit the verified replacement
- **THEN** it reports 503 `telegram_rotation_uncertain` when able to respond and makes the attempted child revision stale without overwriting concurrent changes
- **AND** it never retries the revocation automatically or substitutes a current-token lookup for rotation
- **AND** a later valid credential, a management event or resumed polling cannot turn this response into a confirmed rotation

#### Scenario: Confirm another rotation after uncertainty

- **WHEN** a client repeats the same request after uncertainty, including after a gateway restart
- **THEN** the old revision is rejected with 409 `telegram_bot_changed` before another revocation
- **AND** a new request with refreshed revisions and a ready manager can rotate again without any intervening recovery
- **AND** the gateway accepts the fresh request even if the previous credential is still usable

#### Scenario: Refuse unsafe or stale updates

- **WHEN** a competing edit, manager change or removal overtakes the remote call
- **THEN** the response cannot overwrite a newer credential, complete a later rotation or recreate a deleted account
- **AND** a definite rejection by Telegram leaves the saved credential intact and does not create an uncertain outcome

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
