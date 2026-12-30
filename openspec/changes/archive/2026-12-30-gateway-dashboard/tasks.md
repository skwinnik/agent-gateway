# Tasks

## 1. Shared daemon operations

- [x] 1.1 Extract typed operations from `apps/gateway/src/admin.ts` and keep the private socket as a CLI adapter. Test name and mode validation, version pinning, shell quoting, two-line command output and unchanged status, reconnect and revoke behavior.
- [x] 1.2 Create the daemon and issue its initial token atomically. Use a temporary SQLite database and a controlled clock to verify rollback on failure, the exact 15-minute expiry, single-use redemption and persistence without cleartext credentials.
- [x] 1.3 Add collection and detail reads combining stored records with the active registration's OS and version. Test pending after enrollment, registration, replacement, stale close, heartbeat loss, revocation and restart. Verify CLI status agrees with the shared view.
- [x] 1.4 Update `docs/architecture.md` with the public API requirement for every dashboard operation. Check that the diagram shows the separate management and WSS listeners, private CLI socket, shared operations and single owner of live registrations.

## 2. Public management API

- [x] 2.1 Add the independent management listener and its host and port options to `gateway serve` and help. Test default loopback binding with public WSS, explicit binding and warning, no management login, inaccessible management routes on WSS, port conflicts and cleanup on shutdown.
- [x] 2.2 Define the versioned schemas in TypeScript. Implement list, detail and create under `/api/v1/daemons`. Exercise both modes over HTTP without browser state and check response shapes, expiry, an empty collection, unknown IDs, invalid input and storage errors against the API spec.
- [x] 2.3 Bound input, enforce JSON creation requests and check browser origins and loopback Host values. Test rejected requests leave no records, direct clients without Origin work, creation returns `no-store`, and reads, errors and logs never reveal enrollment credentials.
- [x] 2.4 Publish `/api/v1/openapi.json` and bundle the interactive reference at `/docs`. Derive the typed client from the same contract. Check documented operations against live HTTP responses and execute a list request through the reference with external networks unavailable.
- [x] 2.5 Use the public-docs skill to add `public-docs/management-api.md`. Cover listener flags, unauthenticated access, trusted network boundaries, SSH tunneling, Docker port mapping, OpenAPI and create/list/detail examples. Run the examples and check all published secrets are placeholders.

## 3. Live connection updates

- [x] 3.1 Implement and document `GET /api/v1/events` in OpenAPI and the typed client. Test the initial `daemons` event against the list response and verify CLI and API creation, registration, replacement, invalidation and disconnect publish current snapshots without credentials.
- [x] 3.2 Handle reconnects, slow clients and stream cleanup. Test two subscribers, missed updates, delayed socket closes and restart. Verify closing one browser leaves WSS and other subscribers connected and shutdown releases streams and timers.
- [x] 3.3 Use the public-docs skill to extend `public-docs/management-api.md` with an SSE example and snapshot recovery semantics. Run the example through disconnect and reconnect and compare its final result with the list endpoint.

## 4. React dashboard

- [x] 4.1 Configure React, TypeScript, Vite+, Tailwind CSS and shadcn/ui in `apps/gateway`. Add `dashboard-01` via pnpm from the root, remove demo content and check the responsive layout. Verify the frozen lockfile installs with the 24-hour minimum release age intact.
- [x] 4.2 Configure the development API proxy with SSE and serve built assets from the management listener. Verify `pnpm build` produces both `dist/index.mjs` and `dist/client` in the gateway and unknown API routes never fall back to HTML.
- [x] 4.3 Implement the Daemons page using the typed public client. Test loading, empty, failed, stale and restored views, duplicate names with distinct IDs, current OS and version, and live status changes without manual refresh.
- [x] 4.4 Implement Add daemon with name, mode descriptions and one submit per attempt. Test both launch modes, validation, exact command copying, manual selection, expiry, dismissal, successful registration and recovery after an uncertain POST. Verify refresh cannot recover the command from browser storage.
- [x] 4.5 Use the public-docs skill to update `public-docs/overview.md` and `public-docs/daemon-setup.md`. Link the management guide and walk through opening the panel, choosing a mode, copying the command, confirming registration and replacing a lost command through the CLI. Check links and labels against the running UI.

## 5. End-to-end verification

- [x] 5.1 Exercise the installed npm gateway and Docker image outside the checkout. Verify CLI help and version, dashboard assets, interactive docs and the API work from the packaged artifacts, including a container with a loopback-only published management port.
- [x] 5.2 Complete onboarding once through the dashboard and once through an independent HTTP client using a real daemon. Check both flows use only documented management requests and observe matching IDs and states through registration, disconnect, gateway restart and reconnect with saved credentials.
- [x] 5.3 Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate gateway-dashboard --strict` from the repository root and resolve failures.

## 6. Delete a daemon from the gateway

- [x] 6.1 Add deletion by ID to the store and shared daemon operations. Test pending, online and offline records, duplicate names, unknown IDs and a failed SQLite delete. Reopen the database and verify the deleted ID, key and outstanding token remain unusable while `revoke` still preserves a record for recovery.
- [x] 6.2 Invalidate registered and authenticated sockets after deletion commits and publish the updated collection over SSE. Test two subscribers, deletion without an active socket, the last record, late registration and stale closes. Verify one snapshot per deletion and no disconnect or event on storage failure.
- [x] 6.3 Expose `DELETE /api/v1/daemons/{daemonId}` in the management server, typed client, OpenAPI and interactive reference. Update the warning for non-loopback binds. Test an empty 204 response, invalid IDs (400), disallowed hosts and origins (403), unknown and repeated IDs (404) and storage errors (500). Check that the WSS listener cannot delete records.
- [x] 6.4 Add **Delete daemon** to each dashboard row with confirmation showing the name, full ID and consequences. Test cancellation, duplicate names, one request per confirmation, failure feedback and live removal across tabs. Verify an open command disappears on confirmed deletion and survives a delayed first snapshot.
- [x] 6.5 Update `docs/architecture.md` and use the public-docs skill to update `public-docs/overview.md`, `public-docs/management-api.md` and `public-docs/daemon-setup.md`. Cover unauthenticated deletion, dashboard confirmation, a DELETE example, live updates, revocation, local uninstall and re-enrollment with a new ID. Check the labels and run the example on a disposable record.
- [x] 6.6 Verify deletion from the dashboard and an independent HTTP client on a test gateway. Check that a connected host loses access, its service and configuration remain intact, other hosts stay connected and the deleted ID stays absent after restart. Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate gateway-dashboard --strict`.
