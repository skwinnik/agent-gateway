# Design

## Context

See [the proposal](proposal.md) for the operator problem. The Managed Bots baseline (`9125654`) renders `ManagedCredentials` on both bot details and agent connection cards. Bot details also offer manual replacement unconditionally. The gateway already verifies the immediate manager, serializes credential changes per child and seals verified tokens. A row in `telegramRotations` currently blocks further revocation until someone replaces or recovers the token.

The shared reader stops on 401. Its startup check, `TelegramApi.inspect`, collapses several failures into `invalid_bot_token`. Delivery can observe a rejection before the reader does.

## Goals / Non-Goals

**Goals**

- Give each account one appropriate dashboard action. Keep proof of a revocation separate from evidence that the bot can connect.
- Allow a deliberate second rotation after uncertainty while fencing stale writes, including across restart.
- Reuse the existing identity checks, protected storage, connection rules and reader lifecycle.

**Non-Goals**

No scheduled rotation, manager election, bot transfers, automatic grants, new public endpoints or changes to how registration obtains its initial token. Keep readiness probes read-only. The public v1 contract for existing standalone accounts stays intact. The linked-account operations are being finalized before their first release.

## Decisions

### Select the action from the parent link

Use a current management entry matching the bot revision. The bot's own management mode describes its authority over other bots and cannot decide how it gets its own token.

| Account state                                  | Configure                                  | Agent integration                                 |
| ---------------------------------------------- | ------------------------------------------ | ------------------------------------------------- |
| Verified root, including a manager             | Change                                     | Existing link to bot details                      |
| Linked, immediate manager ready                | Rotate token                               | Rotate token                                      |
| Linked, manager disabled, connecting or failed | Disabled Rotate token and manager guidance | Same                                              |
| Missing, failed or mismatched summary          | Wait or retry the read                     | Keep the bot link and withhold credential actions |

Recheck both revisions and the relationship at confirmation. Discard a stale dialog. Keep the existing shared controls. A manual fallback during a failed read could expose the wrong action. Show an unconfirmed outcome in the initiating view. The Telegram tree counts actual operating errors and review states. Remove the recovery badge and its contribution to hidden counts. Working credentials alone cannot confirm a revocation.

### Give each accepted rotation one revoking call

Keep the v1 request body with child and manager revisions. Split the public rotation path from internal synchronization. For rotation, acquire the per-child lock, verify the stored relationship and ready manager, then persist an operation marker before calling [replaceManagedBotToken](https://core.telegram.org/bots/api#replacemanagedbottoken) once. A successful response must supply a new token verified by `getMe` for the same numeric bot ID. Commit through the existing replacement transaction, checking the operation, relationship and both revisions again. Never substitute [getManagedBotToken](https://core.telegram.org/bots/api#getmanagedbottoken) or replay a revocation on transport failure.

- On success, advance the child revision once and clear the marker. A definite refusal leaves the credential intact and clears only this attempt.
- On an ambiguous response, failed verification or failed local commit after dispatch, report `telegram_rotation_uncertain`. Advance the child revision once if it is still current, without changing its credential. Clear the private marker in that same transaction. Use normal revision reconciliation, including invalidation of pending setup requests. Never overwrite an intervening edit or resurrect a deleted account.
- If the process stops before that revision change, reconcile surviving markers before accepting writes on startup. For each surviving child, advance the revision only if it still equals the marker's revision. Discard the marker atomically. An intervening change already makes the original request stale. If the write fails, retain the marker and refuse stale submissions until the gateway can complete reconciliation.
- Accept another confirmed request at the refreshed revisions without a recovery step. Check the operation ID on completion so late results cannot clear a newer attempt. Using the existing revision avoids a new request field. Simply deleting the marker on timeout would let a duplicate HTTP submission revoke twice.

On client response loss, report uncertainty locally, reload the account and management summary, then require another confirmation. The server may already have committed successfully. Never infer the outcome from a revision change alone.

### Enforce the same action boundary on the server

Use the stored link at the public bot PATCH boundary. After validating the request and current revision, reject linked accounts with 409 `telegram_bot_managed` before using the submitted token. Check the relationship again before commit. Manual replacement for unlinked accounts and manager-driven installation both reuse the lower-level same-identity write. Guarding that shared write as if all callers were manual would also prevent rotation and synchronization.

Remove `recoverManagedToken` from the resources, dispatcher, typed client, OpenAPI and catalog. An old recover-token request follows the ordinary unknown-route path. Remove `recoveryRequired` from management reads and writes and drop `telegram_recovery_required`. No alias, replacement flag or manual sync action is needed. Retain the internal Telegram lookup for registration and 401 handling. Shipping a legacy recovery endpoint would commit v1 to an unnecessary operation before the first Managed Bots release.

### Synchronize after a confirmed runtime rejection

Preserve the originating Telegram status internally through `inspect` without changing the public validation error. Pass a 401 from a running reader, its startup checks or outgoing delivery to one coordinator per child and credential generation. Keep the initial registration, candidate verification, manager verification and passive readiness checks outside this trigger. A generic invalid input, network failure or management update does not establish that Telegram rejected the stored credential.

1. Ignore cancelled or obsolete work. If rotation holds the lock, recheck after it settles. Discard the failure if a newer credential won. Coalesce simultaneous failures. Do not call the coordinator recursively from verification.
2. Use the stored immediate manager only. If it is unavailable, retain a safe diagnostic and retry when it becomes ready while demand remains. Reuse polling backoff and Telegram retry delays for transient failures. Bound repeated failures for the same rejected credential so a bad response cannot cause a refresh loop.
3. Fetch the current token once per attempt and verify it against the child. Reject the same failed token, a different identity or a stale completion. Guard installation with the captured generation, revisions, link, manager readiness and current demand. Use the existing encrypted replacement path and reader refresh. A failed attempt leaves the saved credential and access state intact.
4. Resume the single reader only for enabled connections, discovery or management demand. Keep cursor, receipts, activations, assignments and eligible history. Preserve changed-user review and paused connections. Retain the delivery outcome of the failed call. Never replay a possibly sent message, decision or agent turn to repair authentication.

A periodic fetch would contact Telegram even for healthy and idle accounts. A rotation on 401 could revoke a legitimate token held by other clients. Restrict both paths to their own triggers.

## Risks / Trade-offs

- A later rotation revokes the then-current token, possibly issued by the previous attempt. Warn about other clients at every confirmation.
- Manager startup can lag child polling. Recheck pending demand when management becomes ready and cancel pending work on shutdown, removal or a credential change.
- A linked bot with an unavailable manager cannot accept a manually supplied token. Explain how to restore the immediate manager. Disabling it retains the link. Deleting it unlinks direct children and changes the available action.
- The parallel `simplify-dashboard-navigation-and-controls` change also edits the Telegram table. If it lands first, carry forward its badge hints, keyboard and touch behavior, and placement of hidden counts when reconciling the two table requirements.

## Migration Plan

1. Apply on top of `add-telegram-managed-bots`. Reconcile any subsequent Telegram table changes before syncing the affected requirements.
2. Ship the server, dashboard and typed client together before releasing Managed Bots. Clients of the development build must remove manual recovery and field checks, read `managedBy` and refresh both revisions before each new rotation. A client cannot infer revocation from successful polling.
3. Reconcile any private rotation records from the development build as described above. Check repeated startup with changed-user review pending. Never send a revocation at startup.
4. To roll back a development deployment, stop writes, let in-flight requests settle and switch the gateway and dashboard back together with the current database and matching key. The earlier build exposes manual recovery again. Restoring a database cannot undo a Telegram revocation.
