# Proposal

## Why

A managed Telegram bot currently offers three token actions and can block another rotation after a lost response. An operator who suspects a leak needs to revoke the token with confidence. The gateway can handle a rejected credential on its own.

## What Changes

- Show **Rotate token** as the only credential action for a linked bot, including a bot that manages other bots. Label the manual replacement button **Change** beside **Bot token** for accounts without a parent. Remove **Recover token** and manual replacement prompts for linked bots from both bot details and agent integrations.
- Ask for confirmation before revocation. Each accepted rotation calls Telegram once to revoke the current token and issue a new one. Reading a working token can never establish that the requested rotation succeeded.
- Report an uncertain result honestly. Allow a fresh, explicitly confirmed rotation even after a restart. Prevent duplicate requests from revoking twice.
- When Telegram rejects a linked bot's stored token with 401 during operation, fetch the current token through its manager, verify the identity and resume eligible work automatically. Preserve connection state, review requirements and history.
- **BREAKING** for clients of the unreleased Managed Bots feature. Reject token PATCH on linked bots, remove `POST .../recover-token`, `recoveryRequired` and `telegram_recovery_required`, and publish only rotation for managed credentials. Keep token registration and same-bot PATCH for accounts without a parent.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `domain/telegram-gateway` defines the action for each account, confirmation, retry and status across dashboard views.
- `system/telegram-management-api` restricts manual replacement, removes public recovery and defines revocation, uncertain outcomes and repeat requests.
- `system/telegram-delivery` defines automatic synchronization after credential rejection and continuity of the shared reader.

## Impact

This change builds on `add-telegram-managed-bots` (reviewed at `9125654`). Its requirements and implementation must be present before applying or archiving these deltas. The planning checkout at `fa6290d` predates that work.

Finalize this contract before the first Managed Bots release. Scripts using the development version must stop sending manual credentials for linked bots and remove recovery calls and field checks. Existing standalone bot clients keep their v1 operations.

Operators can rotate a managed credential without handling secrets or choosing a recovery procedure. A disabled manager retains its links. Removing it restores manual replacement for its direct children.

Update the Telegram services, account storage, API routes, typed client, API reference, dashboard, tests and Storybook in `apps/gateway`. Document the action choices and failures in `public-docs/telegram.md`, the effect on connections in `public-docs/agents.md` and the retry contract in `public-docs/management-api.md`. Update `docs/architecture.md` for the two credential paths. No new dependency or daemon change is needed.
