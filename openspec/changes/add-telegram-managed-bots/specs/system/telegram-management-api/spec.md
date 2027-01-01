# Spec Delta

## ADDED Requirements

### Requirement: Publish managed bot operations alongside the existing v1 API

Every management action and status below SHALL be available to external clients and the dashboard through the same documented, non-cacheable HTTP operations under `/api/v1/gateways/telegram`. Apply `system/gateway-management-api` and the existing credential protections. Keep the existing bot, connection, discovery and readiness schemas and routes unchanged.

#### Scenario: Complete setup with a script

- **WHEN** a client follows the published OpenAPI operations to register a manager by token, enable its role, create a request and present its link to a Telegram user
- **THEN** after that user confirms creation in Telegram, a second client can read and confirm the request, connect the returned bot, configure access and enable the connection using only the public API
- **AND** the clients need no dashboard state, agent command, public callback or access to the bot's token
- **AND** the same API supports cancellation, role changes, token rotation, recovery and local removal

#### Scenario: Preserve the previous client contract

- **WHEN** an existing client lists bots after a managed registration
- **THEN** the new bot appears as an ordinary account with the existing strict fields
- **AND** bot POST still accepts only `token`, account PATCH still requires exactly `revision` and `token`, and the retired routes stay absent
- **AND** unsupported fields, malformed IDs and invalid bodies on new operations return 400 `invalid_request` without side effects

### Requirement: Inspect and change bot management mode

`GET /bot-management` SHALL return 200 with an `accounts` array. Each entry contains `botId`, `revision`, boolean `managerMode`, management `status` (off, connecting, ready or error), nullable safe `diagnostic`, live `requestIds`, nullable `managedBy` and boolean `recoveryRequired`. `PATCH /bots/{botId}/management-mode` SHALL accept only `revision` and boolean `managerMode` and return the updated entry (200).

#### Scenario: Inspect a managed relationship without the dashboard

- **WHEN** another client inspects a registered managed bot
- **THEN** its `managedBy` contains the local `managerBotId`, last `reportedUserId` and boolean `userChanged` for the warning in `system/telegram-delivery`
- **AND** after a changed user is reported, the warning persists across restart until the operator explicitly enables a connection at the new revision or the local relationship is removed
- **AND** the management summary includes accounts with no manager relationship, with `managedBy` set to null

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

### Requirement: Rotate or recover a managed credential

POST on `/bots/{botId}/rotate-token` or `/bots/{botId}/recover-token` SHALL accept only the managed account's `revision` and `managerRevision` and return the verified account (200). Rotation revokes the old token. Recovery reads the current one without revocation. Both MUST use the stored relationship, protect credentials and preserve same-bot continuity under **Verify and protect bot credentials**.

#### Scenario: Rotate once through the correct manager

- **WHEN** a client rotates a linked bot at current revisions
- **THEN** only that bot's credential changes, its revision advances once and its manager and siblings keep their revisions
- **AND** either stale revision returns 409 `telegram_bot_changed` and a competing operation cannot revoke another token, including when a client repeats the original request after success
- **AND** an unlinked bot or unavailable manager returns 409 `telegram_manager_unavailable` without calling a replacement method

#### Scenario: Recover an uncertain remote result

- **WHEN** the gateway cannot establish whether revocation succeeded or cannot commit the verified replacement
- **THEN** it reports 503 `telegram_rotation_uncertain` when able to respond, persists `recoveryRequired` across restart and blocks another rotation with 409 `telegram_recovery_required`
- **AND** recovery can install the current same-bot token and clear the warning without a second revocation, even if the old credential no longer works
- **AND** failed recovery retains the warning and a verified manual same-bot replacement remains available
