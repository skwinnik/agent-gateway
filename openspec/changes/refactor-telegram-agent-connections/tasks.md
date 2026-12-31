# Tasks

## 1. Connection policy and assignment rules

- [x] 1.1 Define the bot, connection and settings schemas in `apps/gateway/src/telegram/policy.ts`. Cover empty disabled defaults, independent pairs, explicit denials, inherited fields and rejection of nested agent IDs in `policy.spec.ts`.
- [x] 1.2 Implement per-bot private user, group default and exact topic lookups. Test disjoint users, reserved disabled claims, duplicate ownership, General, threadless groups, future topics and identical IDs on other bots in the policy and normalization suites.
- [x] 1.3 Apply the selected connection to access, addressing, Queue, Steer and reviewer checks. Extend the existing behavior matrices with an explicit restricted topic over an open group and assert no fallback on any failed check.
- [x] 1.4 Update `docs/architecture.md` and use the public-docs skill for `public-docs/agents.md`. Verify that examples distinguish bot credentials, per-pair grants and per-location history and agree with the policy tests.

## 2. Storage and upgrade

- [x] 2.1 Update `telegram/schema.ts`, `store.ts` and bot persistence for versioned connection snapshots, activation times, scoped challenges and delayed work. Verify a fresh database and a reopened one retain the same public settings without exposing internal fields.
- [x] 2.2 Convert legacy bot policies within the startup transaction before polling. In colocated migration tests compare the old and new effective rules for private users, selected and all topics, cross-agent inheritance, empty lists, disabled bots and missing agents.
- [x] 2.3 Test rollback on a failed conversion and two successive opens of a populated fixture. Verify credential identity, polling cursor, receipts, pending work, retained histories and eligible conversation IDs. Check that obsolete challenges cannot grant access.
- [x] 2.4 Use the public-docs skill to add upgrade and recovery guidance to `public-docs/telegram.md`. Verify it covers the stopped database and key backup, automatic conversion, post-upgrade access checks and rollback after new traffic.

## 3. Bot accounts and agent connection API

- [x] 3.1 Separate public bot accounts, agent connection records and read-only assignment summaries from stored snapshots in `telegram/bots.ts` and `resources.ts`. Adapt `telegram/fixture.ts` and test token-only registration, rotation, shared bots, multiple bots per agent, disabled reservations and absence of unrelated settings and secrets.
- [x] 3.2 Apply revision-checked creation, edits and removal to one pair. Derive source removals from the receiving agent's `moves` and commit once. Test duplicate pairs, unavailable and deleted agents, last disconnect, concurrent claims, wrong owners and rollback on any failed move. Verify transfers of a user, All topics and an exact topic preserve unrelated grants and expose no intermediate owner.
- [x] 3.3 Replace bot batch and discovery routes in `management.ts`, `client.ts`, `resources.ts` and `openapi.ts` with agent connection operations and add the bot assignments read. In `management.spec.ts` check path IDs, DELETE revision, response shapes, strict inputs, typed conflicts, no-store headers, unchanged conversation audit and 404 for retired routes. Verify the reference omits them.
- [x] 3.4 Split shared and connection checks in `telegram/readiness.ts`. Bind every discovery operation in `telegram/discovery.ts` to both path IDs. Test shared groups, empty bots, mismatched reads and cancellations, revoked challenges, stale checks, setup-only polling and rejection of moves during confirmation without consuming the challenge.
- [x] 3.5 Use the public-docs skill to rewrite the Telegram examples in `public-docs/management-api.md`. Verify bot registration, agent connection operations, revision handling, assignments, destination PATCH with moves, discovery, both checks and conflict recovery against OpenAPI. Identify retired paths and remove examples using them.

## 4. Delivery and history

- [x] 4.1 Adapt `telegram/polling.ts` to refresh connection policy while sharing one bot reader. Test delayed batches, activation boundaries, credential rotation and duplicate updates across route edits and restarts in `polling.spec.ts`.
- [x] 4.2 Reconcile ownership changes in `telegram/routes.ts`. Test private reassignment across threads, explicit topic moves, disabled reservations, release to All topics, agent deletion and reconnection. Verify unaffected chats retain their sessions and retired routes remain auditable.
- [x] 4.3 Revalidate commands, queued and steering inputs, management resumes and cancellation against the originating connection. Extend the route and turn tests to prove no transfer, replay or unintended change to unrelated queues.
- [x] 4.4 Update Telegram reviews and delivery. Test private review links originating in a group assigned to another agent, stale buttons, independent approvals, revoked senders and unsent commands, reactions and replies after reassignment. Verify dashboard decisions still work under Nobody.

## 5. Agent detail and Telegram dashboard

- [x] 5.1 Link agent names in `components/agents.tsx` to the detail page through `navigation.ts` and `dashboard.tsx`. Test same-name agents, table actions, direct links, reload and browser history for Integrations, Configuration and a specific bot connection.
- [x] 5.2 Build the agent header and Configuration cards. Reuse the edit and delete dialogs. In colocated tests verify chat count, New chat, rename, environment warnings, repair and deletion for the selected agent, including when Telegram fails to load.
- [x] 5.3 Build the default Integrations tab with bot cards and Recent chats. Test agent-specific conversations, links to Chats and empty states. Check the two-column layout at 1280 px and stacked layout at 390 px.
- [x] 5.4 Populate bot cards from the agent's connections and bot identities. Wire shared UI kit controls to the agent routes. Test Connect bot with no registered bots, return from registration, reuse across agents, duplicate prevention, unavailable agents, disabled defaults and independent enable, disable and disconnect.
- [x] 5.5 Mount `telegram-settings.tsx` and `telegram-checks.tsx` on the selected card. Adapt `telegram-assignments.ts` to preview a matching revision and send only the receiving pair's settings and confirmed moves. Test inherited rules, scoped checks and detection, reservation previews, release warnings, cancellation, stale drafts and conflict recovery after switching agents or bots in component tests and `dashboard.spec.ts`.
- [x] 5.6 Simplify `components/telegram.tsx` to account controls, shared checks and agent links. In `telegram.spec.ts` and agent page tests verify token-only setup, rotation, shared checks, removal, no connection editor on Telegram, correct links and safe cleanup for deleted agents.
- [x] 5.7 Use the public-docs skill to update `public-docs/agents.md`, `public-docs/overview.md` and `public-docs/telegram.md`. Walk through agent configuration, bot registration, Connect bot, detection, readiness and upgrade checks. Verify the examples for two private users, All topics with exceptions, approvals and disable versus disconnect against the dashboard.

## 6. Integration verification

- [x] 6.1 Run `pnpm check`, `pnpm test` and `pnpm build` from the repository root and verify all three pass.
- [x] 6.2 Exercise the dashboard and public API on an isolated migrated fixture with simulated Telegram updates. Follow a shared bot's links to both agents. Confirm the dashboard uses the published agent routes for edits, discovery and checks. Verify a move changes both owners in one request, a stale attempt changes neither and both clients agree on conflicts, explicit topic precedence and safe fallback after removal. Restart and confirm unchanged access and history.

## 7. Control Telegram activation through connections

- [x] 7.1 Remove account `enabled` from the bot model and persistence. Update `telegram/policy.ts`, `bots.ts` and fixtures. Test token-only registration, idle accounts, disabled connection defaults and independent private chat settings.
- [x] 7.2 Migrate both single policies and version 2 snapshots in `telegram/migration.ts`. Test all previous switch combinations, the later activation time for active pairs, reserved assignments, cursor and history preservation, rollback and two successive opens. Verify no paused route starts work.
- [x] 7.3 Update the management API, client and OpenAPI. Test that bot reads omit `enabled`, bot writes reject it with 400 without mutation, and token replacement requires `revision` and `token`. Verify connection PATCH still accepts `enabled` and bot status reflects shared polling.
- [x] 7.4 Drive `telegram/polling.ts` from enabled connections and waiting challenges. Test first enable, shared polling, last disable or disconnect, setup-only detection through match, expiry or cancellation, credential failure and recovery, rotation and late batches after re-enable.
- [x] 7.5 Remove bot switch checks from access, routes, reviews and delivery. Test that a disabled owner keeps its assignments, cannot run commands or approve work, and receives no queued input or delayed output while another connection remains active.
- [x] 7.6 Remove bot activation actions and prompts from `components/telegram.tsx` and `agent-integrations.tsx`. Test idle status, agent links and the audience and exception preview on the connection. Verify enabling it needs no further action or bot PATCH.
- [x] 7.7 Update `docs/architecture.md` and use the public-docs skill for `public-docs/overview.md`, `public-docs/agents.md`, `public-docs/telegram.md` and `public-docs/management-api.md`. Check the setup walkthrough, idle state, detection, key recovery, migration and token replacement examples against the dashboard and OpenAPI.

## 8. Verify connection activation end to end

- [x] 8.1 Run `pnpm check`, `pnpm test` and `pnpm build`. On fresh and migrated fixtures with simulated Telegram updates, verify that the dashboard and API agree on idle bots, activation of one of two connections, last disconnect and restart without replay or new access.

## 9. Shared Telegram directory and discovery API

- [x] 9.1 Add SQLite tables and directory reads and writes in `apps/gateway/src/telegram`. In colocated tests open fresh and populated databases, verify the directory starts empty without a data migration, then check persistence after restart, name updates, duplicate names, General, identical topic IDs in different groups and preservation after bot removal.
- [x] 9.2 Implement directory challenges and transactional confirmation alongside `telegram/discovery.ts`. Test first match, five-minute expiry, cancellation, limits, wrong bot or group, stale revisions, cross-use with connection challenges, competing confirmations and rollback. Verify topic and group save together without adding the sender or changing the bot revision.
- [x] 9.3 Extend `telegram/polling.ts` and bot cleanup to handle both challenge types on one reader. In `polling.spec.ts` verify setup before any agent exists, concurrent ordinary traffic, duplicate updates, token rotation, last challenge teardown and no prompts, reactions, decisions, history or grants from setup.
- [x] 9.4 Publish the directory read and start, inspect, cancel and confirm operations in `resources.ts`, `management.ts`, `client.ts` and `openapi.ts`. Verify paths, schemas, statuses, error codes, no-store responses and secret redaction in management tests. Check that the existing connection API accepts IDs independently and retired paths still return 404.
- [x] 9.5 Update `docs/architecture.md` and use the public-docs skill for `public-docs/management-api.md`. Verify the documented directory example against OpenAPI from bot registration through confirmation, read and a separate connection edit. Explain the two discovery scopes and the absence of automatic imports.

## 10. Users & Groups and Telegram rule dropdowns

- [x] 10.1 Add **Gateways > Telegram > Users & Groups** in `components/app-sidebar.tsx`, `navigation.ts` and `dashboard.tsx`. Test direct links, reload, browser history and existing bot links. Verify users, nested group topics, ID fallbacks, loading and retry states, empty lists and Add bot on desktop and mobile.
- [x] 10.2 Adapt the detection dialog in `components/telegram-checks.tsx` for directory discovery. Test bot and kind selection, group-scoped topic commands, candidate review, confirmation, cancellation, timeout, failure and retry. Verify confirmation refreshes the list without a connection PATCH.
- [x] 10.3 Replace all user ID inputs in `components/telegram-settings.tsx` with shared UI kit dropdowns and removable selections. Test private users, selected audiences and approvers at every level, including duplicate display names, repeated selection, empty lists, inheritance and existing IDs absent from the directory.
- [x] 10.4 Replace raw group and topic fields with saved choices. Test group filtering, General versus All topics, resetting topics on group change, disabled reservations and the existing move and release reviews. Verify no Telegram rule field accepts manual ID entry.
- [x] 10.5 Wire **Add user**, **Add group** and **Add topic** inside each dropdown, even when empty. Test keyboard operation, focus return, an unsaved draft, successful selection in the originating field, cancellation, stale results, navigation and discarding the draft after confirmation. Check that only a separate save sends the intended IDs to the connection.
- [x] 10.6 Use the public-docs skill for `public-docs/overview.md`, `public-docs/telegram.md` and `public-docs/agents.md`. Walk through adding an identity before agent creation, reusing it on another bot and adding a missing topic from a draft. Replace manual entry instructions and verify the examples distinguish directory confirmation, rule save and enablement.

## 11. Verify directory reuse end to end

- [x] 11.1 Run `pnpm check`, `pnpm test` and `pnpm build` from the repository root. Using simulated Telegram updates, verify that one bot can save entries before any agent exists and a new agent on a second bot can select them after restart. Add an entry from an empty dropdown mid-edit, discard the rule, then reuse the entry and save. Compare the dashboard and API after each step and confirm no access changed before the rule was saved and enabled.
