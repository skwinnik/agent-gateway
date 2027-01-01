# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Rotate or recover a managed credential`
- TO: `### Requirement: Rotate a managed credential`

## MODIFIED Requirements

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
