# Design

## Context

The Telegram account and identity schemas are strict. `Bots.create` verifies a token, allocates a local ID and stores the credential with a key bound to the local ID, Telegram account and generation. `Bots.edit` checks the same identity and shares a revision with all connection writes. Today the reader runs for enabled connections or temporary discovery and requests only messages and callbacks. The current domain limits account controls and the delivery contract limits idle polling. The deltas change those two constraints while retaining the existing v1 bot contract.

## Goals / Non-Goals

**Goals**

- Keep credentials, update receipts and request state on the operator's gateway. Give a second API client enough information to review, cancel or finish a request after a disconnect.
- Separate a human's consent to create a Telegram bot, the operator's decision to register it and the subsequent grant of agent access.

**Non-Goals**

- No hosted manager, user account session, webhook, bot chat administration, automatic assignment, directory import, remote bot deletion or transfer of existing bots into management.
- No Telegram user restrictions, general profile or topic settings, or changes to gateway authorization. The only Telegram setting this workflow writes is `can_manage_bots`.

## Decisions

### 1. Extend v1 through separate resources

Use the operation shapes in [the API delta](specs/system/telegram-management-api/spec.md). Keep the existing strict account projections for old clients. A single management summary joins local roles, health, open requests and relationships to accounts by UUID. This avoids returning extra fields through every existing list and avoids one remote capability call per row on a dashboard refresh. Keep all routes in the shared resource registry, typed client and generated reference. Parse manager, child and request path identifiers explicitly.

Use explicit opt-in per registered account. Check [getMe](https://core.telegram.org/bots/api#getme) for the account identity, active usernames and management capability. Keep capability observations outside the persisted identity shape. On an explicit mode change call [setMySettings](https://core.telegram.org/bots/api#setmysettings) with just the requested flag when needed, then verify the result. A preconfigured manager still needs local opt-in. A readiness check never writes a setting. Serialize mode changes for the account and recheck revision and credential generation after network calls. If the remote result is uncertain, expose an error and reconcile with a fresh read on explicit retry. Never elect the first bot or equate management with ordinary activation.

### 2. Treat the link as a creation prompt

[Telegram's link](https://core.telegram.org/api/links#managed-bot-creation-request-links) carries a manager and editable suggestions. [ManagedBotUpdated](https://core.telegram.org/bots/api#managedbotupdated) supplies a user and bot, with no gateway request ID, timestamp or event kind. The keyboard alternative also lacks an echoed request ID in [ManagedBotCreated](https://core.telegram.org/bots/api#managedbotcreated) and would require private chat interaction.

```text
Client              Gateway                    Telegram
  | start request      |                          |
  |------------------->| verify manager           |
  |<-------------------| request ID + newbot URL   |
  | present link to user ------------------------>|
  |                    |<--- managed_bot ---------| user confirms
  | read request ----->|                          |
  |<-------------------| candidate + creator      |
  | confirm both IDs ->|                          |
  |                    |---- getManagedBotToken ->|
  |                    |---- getMe as new bot --->|
  |<-------------------| committed idle account   |
```

Persist a five-minute request under the manager UUID and revision. Use the existing discovery lifetime as a default. Enforce one live request per manager and case-folded username. Generate an HTTPS URL from the manager's verified username using path and query encoding. Keep agent context in navigation only. Do not send local IDs, workspace paths or secrets to Telegram.

The requested username narrows the candidate set. It cannot prove who opened a link or whether an event represents a fresh creation. Display the numeric bot and creator identities and require the client to echo both for the exact request. Never confirm the first event automatically. If the user edits the display name, show the observed value. If they change the username, explain the mismatch policy up front and offer the ordinary token path for the resulting Telegram account. A cancelled link can still create an account in Telegram.

### 3. Commit registration once

Add separate SQLite records for manager roles, managed account relationships and registration requests. Store only scoped observations and state, with a unique relationship per local child. Reuse the unique Telegram account constraint across both registration methods. Keep terminal request outcomes for a bounded recovery period, clear personal details when no longer needed and remove requests on manager deletion.

Use a short read to validate the match before requesting a token. Pass the observed bot's numeric Telegram ID as `user_id` to [getManagedBotToken](https://core.telegram.org/bots/api#getmanagedbottoken). Verify the returned token's bot ID and intended username with `getMe`. Perform remote calls outside SQLite transactions. In one transaction check the live manager, revision, request, expiry, candidate and uniqueness again, insert an ordinary sealed idle account, record its manager and mark the request confirmed. Share the verified insert path with token registration. Committing a standalone bot before linking it would leave an orphan on cancellation or storage failure.

Invalidate live requests on manager revision changes, including connection edits. Terminal success remains observable after a lost response. Disabling a manager invalidates pending requests and suspends the role. Deleting it also unlinks its children. Manual credentials continue to work independently. Deleting a child clears its local link. Re-adding an account by token never restores a relationship implicitly. Local deletion cannot revoke the manager's underlying authority at Telegram.

### 4. Share the existing reader

Extend the predicate in `telegram/polling.ts` with manager demand. Use one reader and add `managed_bot` to its update filter for managers. Keep message handling, outbox, reviews and feedback gated by their existing activation or discovery requirements. Management status tracks the reader independently from ordinary bot status. Report conflicts, permission loss and unavailable credentials without removing webhooks or taking over another consumer.

Handle validated management events inside the existing receipt and cursor transaction. Prioritize a registered identity over pending requests. Ignore unrelated accounts and service messages. Invalidate conflicting matches. Never fetch tokens or invoke agents from the receipt handler. A separate polling loop could consume the wrong updates or advance the shared cursor twice.

For a linked bot, compare the reported user ID with the last observation through that manager. A change is a warning signal. Record it, disable enabled pairs in one revision and apply the existing pause and reconciliation rules. Preserve reservations and show the warning alongside the bot before re-enabling. An echo with the same user ID cannot trigger a rotation. If the child token fails independently, offer explicit recovery. [Telegram retains updates for at most 24 hours](https://core.telegram.org/bots/api#getting-updates), so a missing event cannot establish ownership or credential validity.

### 5. Separate rotation from recovery

Both actions resolve the stored manager and child and verify current revisions before using either credential. Serialize credential changes per child. Check storage availability and manager authority before revocation. Persist a rotation marker with a unique operation ID and both account versions before calling [replaceManagedBotToken](https://core.telegram.org/bots/api#replacemanagedbottoken) once. A competing call must see the marker. Never automatically retry this remote mutation.

Verify the returned token and commit the same-bot replacement and marker cleanup together using the existing generation, reconciliation and reader refresh rules. A stale completion cannot overwrite a later edit or recreate a deleted record. Clear the marker on definite rejection. If the response, verification or commit is uncertain, expose recovery required even after restart. Recovery reads the current token and uses the same verified replacement path. A verified manual replacement also clears the marker. Keep credentials out of request records, URLs returned to clients, alerts, raw errors, logs and examples.

### 6. Reuse registration navigation

Use a shared managed registration dialog in the Telegram page and the agent connection flow. List managers independently of bots already connected to the agent. Preserve the existing manual form and return link. Resume a live request by manager and request ID from its table row on Telegram or the existing request action in Agent Integrations. Refetch the original agent and verified account on return. Offer an explicit connection choice only if the agent is still available. Keep the new bot idle and link to it if the agent disappeared. Automatic connection on registration would change the existing pair contract.

### 7. Build the tree from recorded relationships

Join `listBots` and `getBotManagement` by `botId`. Index children by `managedBy.managerBotId` and traverse from accounts with no parent, preserving list order among siblings. A bot can have both a parent and children. Following the stored link keeps the branch intact when management is off or unavailable. Deletion clears only direct links, so the next refresh promotes those children with their subtrees. If the summary is missing or inconsistent, keep accounts accessible once each, mark unresolved relationships as unavailable and offer retry. Guard against duplicate visits.

Use the UI Kit `Table`, `Button` and `Badge` in the Telegram feature. Indent the first cell by depth. Give branches a named disclosure button with `aria-expanded`, separate from the username link, and make the parent relationship available to screen readers. Start expanded and retain collapsed bot IDs across refreshes. Keep the name, status and disclosure usable at mobile widths. Count distinct hidden descendants requiring review, recovery or a retry, including polling and management errors. A waiting request contributes no alert. Compute counts before hiding rows so nested branches count each affected row once.

### 8. Keep bot health and registration stages distinct

Use the five columns in [the domain delta](specs/domain/telegram-gateway/spec.md). Keep agent labels and the exact ordinary polling state. Show the bot's own management state for managers, retained branches and failed setup attempts. Use a dash when a column does not apply. Derive **Status** from existing observations without running **Check readiness** per row.

- Show **Ready** for ordinary `polling`, **Idle** for `idle` and **Connecting** for `connecting` when no action is required.
- Show **Not ready** with the safe polling diagnostic on `error` or **Token recovery** for `recoveryRequired`. Preserve both reasons when they coincide.
- Show **Review connections** for `managedBy.userChanged`. Keep it alongside any failure or recovery reason. These actions take precedence over a routine status. Keep management errors and their diagnostics in **Management**.

The summary supplies only live request IDs. Read `getManagedRequest` for those IDs on list refresh and reconnect, including in collapsed branches. Key results by manager and request ID and discard late responses for superseded reads. Show loading or retry in the affected row until its state is known. Map `waiting` and `matched` to the stages in the domain delta. Replace numbered review buttons on the Telegram page with these rows. Keep the shared dialog responsible for checking the current match, displaying both identities and confirming registration.

Refresh accounts and management together after a terminal result. Drop closed requests and reconcile a confirmed request by `registeredBotId` to avoid duplicate rows after a lost response. Keep terminal explanations in an open dialog. This uses the existing API and adds reads only for live requests.

## Risks / Trade-offs

- [Manager credentials can access several bots] → Explain the scope before opt-in. Keep the management listener private and use existing protected storage. Local removal alone does not remove Telegram-side authority.
- [Unrelated or delayed events share the same payload] → Require scoped matching and explicit review. Scripts must check the intended identities before confirming. Unmatched accounts can still use manual registration.
- [Remote changes cannot roll back with SQLite] → Check revisions twice, expose uncertainty and reconcile state before another mutation.
- [An idle manager keeps a network request open] → Reuse the existing long poller, backoff and cancellation rules. Other idle accounts incur no additional traffic.

## Migration Plan

1. Deploy the gateway and dashboard together. Add the management tables in the existing startup transaction with empty defaults. Preserve stored account JSON, credentials, connection policies, receipts and cursors. No remote setting changes on upgrade.
2. Verify manual registration and existing routes, then opt in a manager. Exercise creation, registration and a separate connection with simulated updates before enabling real traffic.
3. Before rollback, stop new requests, resolve uncertain rotations and disable management explicitly. Keep the current database and matching key. Older code can use ordinary stored account credentials but cannot process manager updates. Recheck roles and relationships on upgrade after rollback. Never restore stale polling progress or assume a database rollback restores revoked Telegram tokens.
