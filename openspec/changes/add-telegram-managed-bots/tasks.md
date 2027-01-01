# Tasks

## 1. Manager configuration and storage

- [ ] 1.1 Add SQLite storage for manager roles, links, requests and recovery markers in `apps/gateway/src/telegram/schema.ts` through the existing startup transaction. Test fresh and populated databases, two reopens and rollback in the schema and migration suites. Compare account JSON, credentials, permissions, history, cursors and receipts before and after upgrade.
- [ ] 1.2 Extend `telegram/api.ts` with typed capability checks and scoped mode changes. In `api.spec.ts` simulate pre-enabled, missing, refused and confirmed capabilities, mismatched identities and network errors. Assert that only explicit writes can send `can_manage_bots` and that no token appears in failures.
- [ ] 1.3 Implement local opt-in, revision checks, role status and disable or removal cleanup alongside `telegram/bots.ts`. Test idempotent mode writes, interrupted verification, concurrent edits, association preservation on disable, unlinking on deletion and continued use of independent child tokens. Verify no bot becomes a manager on registration or restart.
- [ ] 1.4 Update `docs/architecture.md` with the account relationship, separate management and agent permissions, storage, upgrade and rollback. Check the lifecycle description against the database reopen tests.

## 2. Creation requests and delivery

- [ ] 2.1 Implement request creation, bounded retention, lookup and cancellation in the Telegram service. Add colocated tests for username and name validation, URL encoding, case-insensitive conflicts, distinct managers, expiry, restart, revision changes and cancellation. Verify creation URLs contain no local IDs or secrets.
- [ ] 2.2 Extend `telegram/polling.ts` with manager demand and the `managed_bot` update type. In `polling.spec.ts` verify a manager-only reader, shared discovery and agent traffic, last-demand shutdown, independent health, restart, webhook conflicts and stale batches. Confirm no administration commands, agent listings or prompts are introduced.
- [ ] 2.3 Validate observations and commit matching with the receipt and cursor. Test malformed, unrelated, late, duplicated and conflicting updates, service messages, renamed users and already registered bots. Check that management events alone cause no credential requests, new accounts, history, reactions, directory entries or grants.
- [ ] 2.4 Handle changed reported user IDs through existing pause and reconciliation behavior in `telegram/bots.ts` and `telegram/routes.ts`. Test warning persistence, one revision advance, disabled connections, reserved assignments, cancelled work, invalidated decisions, suppressed replies and explicit re-enablement. Verify an unrelated manager and same-user echoes have no effect.
- [ ] 2.5 Implement confirmation using `getManagedBotToken`, `getMe` and the shared verified insert path. Test simultaneous confirmations, swapped IDs, expiry or deletion during verification, duplicates against manual registration, key failure, transaction rollback and a lost success response. Verify only one sealed, idle account with no grants survives.
- [ ] 2.6 Update the Telegram reader and request lifecycle in `docs/architecture.md`. Trace concurrent discovery, a matched request and an accepted agent message through one cursor and compare the documented outcomes with the polling tests.

## 3. Rotation and recovery

- [ ] 3.1 Implement revision-checked rotation with a durable operation marker and explicit non-revoking recovery. In colocated Telegram tests simulate competing calls, stale manager and child revisions, rejection, a timeout after revocation, storage failure, restart and deletion mid-flight. Assert at most one `replaceManagedBotToken` call and no blind retry.
- [ ] 3.2 Share the verified token replacement and reader refresh path with manual replacement. Extend credential, polling and route tests to verify identity checks, old reader cancellation, preserved mappings and cursor, recovery marker cleanup, safe errors and unchanged siblings. Confirm the database and public records contain no plaintext token.
- [ ] 3.3 Update `docs/architecture.md` with the recovery marker and remote failure boundaries. Verify the described recovery after an interrupted rotation preserves the latest credentials and polling state in a reopened fixture.

## 4. Management API and client

- [ ] 4.1 Publish the management summary, mode change and request start, inspect, cancel and confirm operations in `resources.ts`, `management.ts`, `client.ts` and `openapi.ts`. In `management.spec.ts` check strict bodies, scoped path IDs, response codes, state transitions, lost-response lookup, safe diagnostics, host and origin checks and no-store headers.
- [ ] 4.2 Publish both managed token actions through the same registry, client and reference. Verify operation-specific conflicts and recovery errors against OpenAPI, including a stale retry. Test that responses, examples and errors never expose credentials and that old bot schemas, connection operations and retired route behavior are unchanged.
- [ ] 4.3 Use the public-docs skill to update `public-docs/management-api.md`. Check the example requests against the published API from first token through mode enablement, human creation, both reviewed IDs, confirmation, separate connection setup, cancellation, recovery, rotation, disablement and local removal.

## 5. Dashboard and Storybook

- [ ] 5.1 Add management status, relationship and mode controls to `components/telegram.tsx` with shared UI Kit controls. Test no manager, opt-in, verification error and retry, independent idle status, affected bots before disable or removal and unchanged token-only registration in `telegram.spec.ts`.
- [ ] 5.2 Add the managed registration dialog using the published client. Test manager selection, the Telegram link, username edit guidance, pending and matched reviews, numeric identity confirmation, cancellation, expiry, stale revisions, reconnect and recovery of a confirmed account. Verify no child token entry or implicit setup writes.
- [ ] 5.3 Expose the same creation flow from `components/agent-integrations.tsx`. Test return to the intended agent, a manager already connected to it, an existing selectable bot, agent loss, navigation during confirmation and explicit disabled connection creation with empty grants in `agent-integrations.spec.ts`.
- [ ] 5.4 Add rotate and recover actions and the changed-user warning to Telegram account and connection views. Verify explicit rotation confirmation, disabled actions for unavailable managers, recovery without repeated revocation, manual fallback and a fresh audience review before re-enabling a paused connection.
- [ ] 5.5 Update Storybook **Pages/Telegram** bot list, bot detail, creation dialog and **Agent Integrations** stories. Add manual-only, ready manager, manager error, pending, matched, expired, changed user, unavailable manager and uncertain rotation states. Use synthetic responses and inert links. Run `pnpm storybook` and verify disabled actions, keyboard focus, retry, return to the agent and reconnect at desktop and mobile widths without contacting Telegram.
- [ ] 5.6 Use the public-docs skill to update `public-docs/overview.md`, `public-docs/telegram.md` and `public-docs/agents.md`. Walk through manual and managed setup, identity review, username mismatch, separate access grants, token recovery and the effects of disabling or removing a manager. Compare steps and labels with the dashboard and verify that gateway permissions remain authoritative.

## 6. Integration verification

- [ ] 6.1 On an isolated gateway with simulated Telegram, have one HTTP client configure a manager and request creation. Simulate user confirmation in Telegram. Use a second HTTP client without browser state to inspect and confirm, connect, configure, enable, rotate, recover and remove. Verify one ordinary prompt reaches only the chosen agent after enablement and the dashboard observes the same states.
- [ ] 6.2 Repeat registration alongside a manually registered bot on an upgraded fixture. Interrupt polling and rotation, restart, replay updates and check conflicts, warning persistence, retained histories and independent credentials. Confirm that no Telegram user restrictions or unrelated settings were written.
- [ ] 6.3 Run `pnpm check`, `pnpm test` and `pnpm build` from the repository root and verify all three pass.
