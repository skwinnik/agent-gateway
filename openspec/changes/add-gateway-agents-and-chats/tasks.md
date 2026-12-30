# Tasks

## 1. Gateway storage and lifecycle

- [x] 1.1 Add the agent, conversation and message tables and indexes to `apps/gateway/src/store.ts` or adjacent storage modules. In colocated tests, upgrade an existing daemon database twice, reopen it and verify preserved credentials, IDs and history.
- [x] 1.2 Implement agent creation, lookup, counts, renaming, revision changes, repair and soft deletion. Test shared runtimes, rename-only edits, changing multiple fields once, moving back to an old environment and preserving the first read-only reason across later changes.
- [x] 1.3 Persist independent conversations, original snapshots, ordered message pairs, titles, activity and archive state. Test rollback during an insert, restart, duplicate timestamps, archived locks, manual titles and lookup of a deleted agent's last name.
- [x] 1.4 Update `docs/architecture.md` to distinguish stored conversations from future AgentSession execution. Verify the lifecycle table covers availability, permissions, archive state and environment history.

## 2. Daemon and runtime dependencies

- [x] 2.1 Extend daemon deletion to invalidate dependent agents and lock chats in the same transaction. Use `store.spec.ts`, `events.spec.ts` and management tests to verify rollback, correct socket closure, one post-commit snapshot and no invalidation on rotation or disconnect.
- [x] 2.2 Share current runtime list validation across management routes and binding saves. Test that same-name hosts resolve by ID, unsupported hosts fail safely, stale replies cannot affect new bindings and selecting a runtime never checks or launches it.
- [x] 2.3 Reconcile confirmed removal and observed absence against the selected daemon. Test local removal, same-ID recreation before and after observed loss, explicit repair, uncertain replies, failed reads, a local write failure after remote success and removal racing an edit. Verify no remote write is replayed.
- [x] 2.4 Use the public-docs skill to update `public-docs/daemon-setup.md` and `public-docs/runtimes.md`. Verify the retirement and recovery steps explain immediate gateway removal, the next successful list after local removal, the observation gap and permanent chat locks.

## 3. Management API and simulated replies

- [x] 3.1 Add strict Zod contracts, shared routing support, store wiring, typed client calls and OpenAPI entries for agent CRUD in `apps/gateway`. Remove the obsolete whole-document agent-term assertion in `management.spec.ts` without replacing it. Run the existing retired-route tests and verify the new top-level operations against their published schemas.
- [x] 3.2 Implement binding and request validation, including a complete environment for repair and name-only changes without host access. Cover malformed, missing, unavailable and deleted records, conflicting edits, workspace syntax and atomic save failures with HTTP tests.
- [x] 3.3 Add conversation creation, combined list filters, detail and metadata updates to the server, typed client and OpenAPI. Test agent-only input, source assignment, archive idempotence, stable activity order, historical snapshots and rejection of forged metadata or chat deletion.
- [x] 3.4 Implement the message endpoint with a deterministic gateway responder and transactional send checks. Test both orderings of a racing edit and send, a non-Web test fixture, read-only and archived chats, input limits, simulated markers and rollback. Verify no chat send reaches a daemon.
- [x] 3.5 Exercise all new operations through the published API in `management.spec.ts`. Check response schemas, error codes, Host and Origin rejection, no-store headers, WSS isolation and absence of transcript content in errors, logs and daemon events.
- [x] 3.6 Use the public-docs skill to update `public-docs/management-api.md` with management access risks, agent and conversation examples, simulated sends and conflict recovery. Run the examples against a development gateway and compare with `/docs`.

## 4. Dashboard navigation and agents

- [x] 4.1 Add Agents and Chats to the global sidebar and mobile drawer with hash navigation. Verify in dashboard tests that Daemons stays at the root, existing runtime navigation works, chat links survive reload and unknown API routes still return errors.
- [x] 4.2 Build the Agents table, search, status filters, counts and actions for starting or viewing chats. Test duplicate names, unavailable rows, empty and error states and navigation with the correct agent ID.
- [x] 4.3 Reuse the daemon dialog patterns for create, edit and delete. Cover runtime loading races, empty and offline hosts, absolute paths, cancellation, affected chat counts, rename without warnings and explicit rebind after loss in component tests.
- [x] 4.4 Use the public-docs skill to add `public-docs/agents.md` and update `public-docs/overview.md`. Follow the documented setup, edit, repair and deletion flow and verify links to the relevant dashboard and host instructions.

## 5. Chat testing and audit UI

- [x] 5.1 Add `@assistant-ui/react` and required rendering dependencies to the gateway with pnpm, preserving the release age policy. Verify the frozen lockfile installs and the dashboard builds.
- [x] 5.2 Implement the split chat view, agent-only New chat dialog, recent activity, previews, search, agent filter, a single Current, Read-only or Archived filter and mobile back navigation. Test filter retention, empty states and independent threads for the same agent.
- [x] 5.3 Connect assistant-ui to the gateway history and send APIs. Test Enter and Shift+Enter, safe Markdown and code display, timestamps, Demo labels, progressive rendering, switching threads mid-reply, reload and send failures without duplicate submissions.
- [x] 5.4 Add the details Sheet, copyable ID, snapshot and read-only explanations. Test an agent move and deletion, audit-only source handling and stale-tab rejection with no composer or disabled action left able to send.
- [x] 5.5 Add Rename, Archive and Unarchive in the list and thread menus. Test changing titles before the first send, manual restoration, retained read-only reasons and continued archive membership after messages.
- [x] 5.6 Use the public-docs skill to add `public-docs/chats.md` and link it from `public-docs/overview.md` and `public-docs/agents.md`. Verify instructions for simulation, details, permissions, renaming, archiving and manual recovery against the UI.

## 6. Integration verification

- [x] 6.1 Run `pnpm check`, `pnpm test` and `pnpm build` from the repository root and verify all workspace checks pass.
- [x] 6.2 Exercise the built dashboard and a second HTTP client against the same gateway. Create two agents sharing a runtime, archive a chat, invalidate its binding, restart and rebind. Verify original snapshots, locked history, writable new chats and isolation of the other agent on desktop and mobile layouts.
