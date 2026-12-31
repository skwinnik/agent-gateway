# Tasks

## 1. Telegram policy and identity

- [x] 1.1 Define the bot, private access, allowed chat, topic, busy and reviewer schemas under `apps/gateway/src`. Test signed and large decimal IDs, General, duplicate rules, invalid triggers and missing versus empty overrides in colocated `.spec.ts` files.
- [x] 1.2 Implement Telegram normalization for human text, topic identity, direct reply targets and addressed entities. Test ordinary reply chains, equal topic IDs in different chats, UTF-16 offsets, case, aliases, commands, forged labels, sender chats, edits, forwarded content and unsupported updates.
- [x] 1.3 Implement the effective policy from `domain/telegram-gateway`. Exercise the full group and topic matrix across audience, response condition, location and sender, plus independent private lists, closed defaults, explicit topic exclusions, overrides and no fallback after denial.
- [x] 1.4 Implement busy and decision eligibility as separate checks. Test inherited Queue and Steer, any accepted message, each trigger and combinations, original versus later replies, author versus everyone, all four **Who can approve in Telegram** modes, required inheritance and changes of turn author. Confirm one-time and persistent choices use the same permission.
- [x] 1.5 Test every cell of the Anna and Boris matrix in both response modes, including a direct untagged reply from Anna, silence for Boris under Mentions and replies and Queue for Boris under All messages. Repeat after completion, with another owner, disabled triggers, broadened steering and denied senders.
- [x] 1.6 Use the public-docs skill to add `public-docs/telegram.md` with the access matrix, decision defaults, private isolation, shared group history and example overrides. Check the worked examples against policy tests.

## 2. Bot storage and management

- [x] 2.1 Add transactional bot, route, receipt, input, decision and outgoing delivery storage to the gateway. In `store.spec.ts` upgrade an existing database twice and reopen it. Verify preserved Web IDs, locks, active sessions, queue order and no implicit connections.
- [x] 2.2 Implement protected credential storage and a bounded Telegram client. Test safe key creation and permissions, missing keys, failed replacement, same-bot rotation, mismatched identities and token removal with a local fake Bot API. Verify no token or token-bearing URL in diagnostics, events, database plaintext or API responses.
- [x] 2.3 Implement create, read, edit and delete under `/api/v1/gateways/telegram/bots`, with typed client and OpenAPI entries. In `management.spec.ts` verify status codes, revision conflicts, strict payloads, duplicate identities, invalid agents, atomic failures, origin and host checks, no-store responses and WSS isolation.
- [x] 2.4 Publish the bot readiness check with typed client and OpenAPI. Test privacy mode, membership evidence, private topics, reaction availability, observed steering, webhook conflicts, unknown results and revision races. Assert that checks never consume updates, change Telegram settings or start agent work.
- [x] 2.5 Add discovery creation, inspection, cancellation and atomic confirmation to storage, management API, typed client and OpenAPI. Test correct user, group and topic scope, single-use codes, candidate substitution, stale revisions, expiry, cancellation and no secret in reads or logs.
- [x] 2.6 Use the public-docs skill to update `public-docs/management-api.md` and `public-docs/telegram.md` for bot CRUD, readiness results, discovery and confirmation examples, diagnostics, token protection, rotation and backups. Verify redacted examples against the published API.

## 3. Source-aware conversations and queues

- [x] 3.1 Separate environment eligibility, Web submissions, trusted Telegram input and operator controls in `history.ts`, `turns.ts`, `coordinator.ts` and management routes. Test forged sources, duplicate IDs, direct Web submissions to Telegram, permanent locks and unchanged Web sends and queues.
- [x] 3.2 Create or recover the active conversation by bot, chat and actual topic. Persist original agent and sender data, including stable author attribution in shared prompts. Test separate private topics, General, shared group context, independent bots, restart and unavailable explicit targets.
- [x] 3.3 Integrate author-aware queue admission and promotion. Test FIFO, rechecking revoked users, new ownership, failure pauses, operator resume and removal, busy conversations in parallel and disabled routes. Confirm no implicit sends on reconnect.
- [x] 3.4 Retire obsolete mappings and invalidate associated work on route, environment and bot changes. Race a pending decision and a queued request against each change. Verify unrelated chats, same-account token rotation, preserved history and no migration of inputs.
- [x] 3.5 Add the Telegram audit endpoint and typed client, update OpenAPI and trigger committed conversation refreshes. Test mapping of authors and dispositions, unchanged strict v1 shapes, replay after reconnect and the absence of denied input and credentials.
- [x] 3.6 Implement scoped command operations for status, queue, stopping a specific turn and retiring an idle mapping. Test no new session on reads, cross-author Stop with paused work, stale cancellation and reset racing a new request. Verify history survives and active or waiting work blocks reset.
- [x] 3.7 Update `docs/architecture.md` for active route ownership and lifecycle. Use the public-docs skill to update `public-docs/agents.md` and `public-docs/management-api.md` with agent overrides, retired routes, audit reads and control versus submission rights. Verify the examples across a route change.

## 4. Negotiated steering

- [x] 4.1 Add the steering subprotocol, readiness signal, scoped request and sequenced result schemas to `packages/protocol`. Test malformed or oversized frames, crossed owners, duplicate input IDs and unchanged original session schemas.
- [x] 4.2 Wire protocol selection and dispatch into daemon registration and the gateway endpoint. Test both mixed-version directions, enrollment, runtime commands, heartbeats, ordinary sessions and absence of steering frames on older connections.
- [x] 4.3 Preserve the live ACP advertisement and adapter identity in `sessions/client.ts` and `pool.ts`. Record compatible adapter version evidence for host-owned fallback. Exercise verified Codex and Claude contracts with TypeScript fixtures plus missing, unknown, changed and incompatible capabilities.
- [x] 4.4 Implement serialized steering on the existing prompt in `sessions/registry.ts` and `prompt.ts`. Verify `injected`, `promptRequired`, permission waits, deadline and cancellation races, ambiguous replies and unexpected autonomous starts. Assert one originating prompt and one terminal outcome.
- [x] 4.5 Persist and reconcile each correction in the gateway. In `turns.spec.ts` and `coordinator.spec.ts` test interleaving with assistant chunks, earlier queued users, normal fallback order, original-reply admission surviving confirmed fallback, turn completion during delivery, lost acknowledgements, process replacement and no retry on unknown consumption.
- [x] 4.6 Update `docs/architecture.md` with the negotiation matrix and input outcomes. Use the public-docs skill to update `public-docs/runtimes.md` and `public-docs/telegram.md` for compatibility, defaults and Queue fallback. Check examples against old and new peers.

## 5. Polling, routing and reply delivery

- [x] 5.1 Connect per-bot long polling to gateway startup and shutdown. Simulate independent bots, first activation, explicit disable and re-enable, normal restart, rate limits, competing consumers, credentials changing mid-poll and clean shutdown with no late writes.
- [x] 5.2 Commit update receipts and admission together before advancing the polling position. Test a crash before and after each commit, repeated updates under edited routes, per-bot ID isolation, malformed updates and no rejected content reaching agent, history or logs.
- [x] 5.3 Connect admitted input to initial turns, Queue or Steer. Use a fake Telegram server and a scripted daemon to check identical private and group topic IDs, one shared group session, original author transitions and isolation between conversations.
- [x] 5.4 Deliver ordered text parts, status notices and terminal outcomes to the original destination. Test Unicode splitting, flood control, missing topics, revoked access, lost send replies and restart between parts. Verify no fallback destination, repeated prompt or accidental publication of internal details.
- [x] 5.5 Handle `/connect` before normal admission with a temporary discovery-only reader for disabled bots. Verify eligible private and group candidates, no parallel reader, no execution or grant before confirmation, malformed codes, replay, wrong bot, concurrent candidates and cleanup on expiry.
- [x] 5.6 Dispatch `/status`, `/queue`, `/stop` and `/new` locally for everyone with access. Test private, group and topic scope, both command forms, unauthorized actors, other bots, forwarded controls, duplicate updates and independence from steering and decision rights.
- [x] 5.7 Deliver ✍️ for queued inputs, 👀 on turn start and ⚡ only for confirmed steering. Test queued promotion, definite fallback, ambiguous delivery, unsupported reactions, late updates and absence of feedback for ignored input. Verify reaction errors cannot affect execution.
- [x] 5.8 Use the public-docs skill to update `public-docs/telegram.md` for long polling, privacy mode, enabling topics, scoped commands, reactions, offline and conflicting connections, delivery errors and recovery. Verify each diagnostic using the fake API and compare the documented retry behavior.

## 6. Decisions in Telegram and Chats

- [x] 6.1 Unify permission and fresh-context claims across management and Telegram. Exercise both race orderings, several outstanding permissions, option scope, current access checks, cancellation, expiry, context loss and uncertain acknowledgements. Verify at most one winning action.
- [x] 6.2 Implement Telegram review buttons, actor-bound private review links and scoped decision callbacks. Test `everyone`, `author`, `selected` and `nobody` policies with one-time and persistent grants and refusals, changes of author, missing membership evidence, exact origin, complete safe details, copied links, revoked permissions and stale actions after restart. Verify review alone grants no private agent access. Switch to `nobody` mid-review and check that stale Telegram actions fail while Chats and the management API can still decide.
- [x] 6.3 Publish decision status to the originating conversation and management observers. Test disabling obsolete keyboards, recording `telegram` with the acting user ID or `management` for dashboard and API decisions, winning from either surface, pending work after Telegram delivery failure and independent decisions in another topic.
- [x] 6.4 Use the public-docs skill to update `public-docs/telegram.md`, `public-docs/chats.md` and `public-docs/management-api.md` for permissions, persistent choices, reviewer restrictions, fresh context and competing clients. Document how **Nobody** limits approvals in Telegram while preserving dashboard and API decisions. Follow both approval paths and verify cancellation and expiry.

## 7. Dashboard

- [x] 7.1 Add Gateways > Telegram navigation, the bot list and creation, rotation, enable, disable and removal actions. Test desktop and mobile links, reload, disabled defaults, duplicate and failed saves, secret clearing, status refresh and destructive confirmation.
- [x] 7.2 Build the settings editor with inherited and effective values, explicit reset, private users, groups, topics, agent selection, busy mode, steer triggers and one **Who can approve in Telegram** selector for all offered choices. Verify **Nobody** maps to `nobody` and the dashboard and API guidance remains visible. Test all combinations, empty selections, broader effective access warnings, privacy diagnostics, Queue fallback and stale edits.
- [x] 7.3 Update Chats details and transcript to show Telegram origin, authors, queued and steered inputs, delivery outcomes and allowed operator controls. Test no composer, pending choices, Stop, queue review, switching threads mid-update, inactive routes and unchanged Web and unknown-source behavior.
- [x] 7.4 Add Check readiness and Detect from Telegram beside manual ID entry. Test actionable diagnostics, retry, loading, one-time command display, preview before confirmation, cancellation and stale responses. Verify a topic match never silently selects every topic.
- [x] 7.5 Use the public-docs skill to update `public-docs/overview.md`, `public-docs/telegram.md` and `public-docs/chats.md`. Verify navigation, readiness, ID detection, inherited overrides, shared command rights, all approval scopes and the original-reply steering example against the desktop and mobile dashboard.

## 8. Integration verification

- [x] 8.1 Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate add-telegram-gateway --strict` from the repository root. Verify the release age policy and that the delta targets the completed chat and ACP baselines.
- [x] 8.2 Exercise the built gateway with two simulated Telegram bots, a real WSS connection and a scripted ACP program. Verify private separation, the full group and topic access matrix, reply locations, shared authorship, queued ownership transfer and independent operator decisions.
- [x] 8.3 Detect a user and a group topic by code, confirm them through the dashboard and exercise the full Anna and Boris matrix. Check feedback on the original messages, all four commands by a non-author, one persistent approval, rejected duplicate actions and fresh context after `/new`.
- [x] 8.4 Repeat a busy topic exchange with an older daemon, a compatible steering daemon and an interrupted connection. Restart the gateway during a steering result and a decision. Inspect transcripts, provider request counts and Telegram sends for lost isolation, duplicated work or credential disclosure.
