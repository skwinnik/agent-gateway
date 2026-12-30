# Design

## Context

`gateway serve` owns the SQLite store, a private Unix socket for the CLI and an HTTPS listener for daemon upgrades. Ordinary HTTPS requests return 404. The CLI currently combines input validation, store operations, command construction and terminal formatting in `admin.ts`. The WSS handler receives OS and version at registration and keeps only the socket. See the [proposal](proposal.md) for the operator workflow.

## Goals / Non-Goals

**Goals**

- Keep one gateway process responsible for registrations, availability and credential issuance across all clients.
- Make the public API independently usable and testable, including the live update stream.
- Preserve the existing CLI output, deployment artifacts and daemon compatibility.

**Non-goals**

- A separate web service, server-side rendering, a new gateway database or a second registration protocol.
- Management accounts, roles, cross-origin browser integrations, connection history or a durable event log.

## Decisions

### 1. Give management its own listener in the gateway process

```text
React dashboard ----+
                    +-- HTTP /api/v1 ----+
External clients ---+                    |
                                         v
Local CLI -------- admin.sock ----> Daemon operations ----> SQLite
                                         |
                                         v
Daemon hosts -------- WSS -------> Live registrations
```

Serve the client at `/`, the interactive reference at `/docs` and the API under `/api/v1` on one origin. Default to `http://127.0.0.1:8080` with independent `--management-host` and `--management-port` options. Keep `--host`, `--port`, the TLS pair and `--url` scoped to WSS. Reusing the public listener would expose unauthenticated provisioning on existing installations that bind WSS to all interfaces.

There is no management login. Warn at startup on a non-loopback management bind that anyone with access can provision and permanently delete daemons. Accept JSON creation requests with bounded bodies, check the Host on loopback and reject foreign browser origins for all operations, including deletion. Do not enable wildcard CORS. Allow direct API clients without an Origin header. Document a local SSH tunnel for remote operators and loopback-only host publishing for containers.

Announce readiness after both listeners start. Close partially started listeners and release the owner lock on startup failure. During shutdown, end event streams before waiting for HTTP connections, then close registrations, the admin socket and storage.

### 2. Share daemon operations and keep transport adapters small

Extract typed operations from `admin.ts` inside `apps/gateway`. The existing Unix socket adapter keeps its owner checks and terminal output, including the exact two-line response for create and reconnect. The HTTP adapter maps explicit routes to operations. Forwarding arbitrary CLI arguments over HTTP would also expose revoke and reconnect beyond the agreed scope.

Validate the name and launch mode once. Insert the daemon and issue its initial token atomically in SQLite. Return the actual stored expiry alongside the in-memory token to the command builder. Use the existing shell quoting and configured public WSS URL. A request's Host header never determines that URL. Keep the command in the creation result only. Build list, detail and event payloads from an explicit set of safe fields.

Pin the npm package to the running gateway version by default. With `gateway serve --dev`, resolve and check the local daemon build relative to the gateway entry point at startup. Use its absolute path for both launch modes. Keep the choice on the server so that the CLI, API and dashboard share the same command, including when Vite proxies the request.

For reads, join durable IDs, names and first registration times with the current in-memory socket, OS and version for each ID. Use the existing pending, online and offline rules for both CLI and HTTP. Store metadata with the acknowledged registration so a late close from an old socket cannot erase newer data. Persisting last-known metadata would require a migration and could make obsolete host details appear current.

Validate the ID as for a detail read. Delete the matching SQLite row in one statement and use the affected row count to detect an unknown ID. The row holds both credential digests, so this also removes access atomically. Calling `revoke` first could disconnect a host even if deletion then failed. Keep `revoke` as the CLI operation that preserves the record.

Only after the delete commits, reuse the WSS invalidation path to terminate every authenticated socket for the ID, including peers awaiting registration, and clear the live registration. A late registration fails the existing identity check. A host retrying with the old key receives `rejectedKey` and suspends retries under `system/daemon-connection`. The service and local configuration stay on the host.

### 3. Treat the documented HTTP contract as the dashboard interface

Follow [system/gateway-management-api](specs/system/gateway-management-api/spec.md). Keep management schemas and route definitions in TypeScript within the gateway, separate from the daemon wire package. Use the same definitions for request validation, OpenAPI and a typed browser client. Serve the reference with bundled assets and examples containing placeholders. Handwritten copies of the contract would drift as the dashboard grows.

| Operation | Request                                       | Result                               |
| --------- | --------------------------------------------- | ------------------------------------ |
| List      | `GET /api/v1/daemons`                         | Collection of safe records           |
| Create    | `POST /api/v1/daemons` with `name` and `mode` | Pending identity, command and expiry |
| Inspect   | `GET /api/v1/daemons/{daemonId}`              | One safe record                      |
| Delete    | `DELETE /api/v1/daemons/{daemonId}`           | HTTP 204 with no body                |
| Watch     | `GET /api/v1/events`                          | Stream of current collections        |

Share the path parameter and error definitions between lookup and deletion. Model the empty success response explicitly so OpenAPI omits response content and the typed client skips JSON parsing for 204.

For every management action, exercise the HTTP operation independently of the UI and check its published schema. A change to the dashboard that introduces an action also delivers its public contract, client support and external example. Clipboard access and dialog state stay local to the browser.

### 4. Stream complete snapshots

Use [Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events) for one-way notifications. Commands already have HTTP responses, so a second bidirectional protocol would duplicate request handling. Polling would delay registration feedback.

Subscribe and emit the initial `daemons` snapshot in a single synchronous turn. Broadcast the current collection after committed creation from either adapter and after registration, replacement, disconnect or invalidation changes the view. Ignore stale socket closes. Each snapshot uses the list serializer. A reconnect always gets a fresh snapshot, which covers missed updates without a replay log.

Publish one snapshot after each committed deletion. Let the deletion operation trigger the update and suppress a second notification from WSS invalidation for that operation. Relying on socket closure alone would miss pending and offline records. The next snapshot omits the ID directly, with no intermediate offline row.

The browser uses the first event to populate the table, avoiding races with a separate initial fetch. Replace the collection by ID on each event. Mark the last view stale on stream errors and clear the warning on receipt of a new snapshot. Release subscribers and keepalive timers on close. A browser disconnect never closes a host connection.

### 5. Manage daemons from the dashboard

Use React, TypeScript, Vite+, Tailwind CSS and shadcn/ui inside `apps/gateway`. Initialize shadcn for [Vite](https://ui.shadcn.com/docs/installation/vite) and add [dashboard-01](https://ui.shadcn.com/blocks/dashboard) with the latest CLI permitted by the workspace release-age policy. Run the generator through pnpm from the root with `--cwd apps/gateway`. Retain the responsive shell, header and table. Remove sample charts, mock data, unrelated navigation and unused dependencies.

Implement [domain/daemon-onboarding](specs/domain/daemon-onboarding/spec.md) with one Daemons page and an Add daemon dialog. Describe foreground and service modes before submission. Disable duplicate submits. Keep the returned command only in transient dialog state. Show Copy, manual selection, expiry and waiting feedback. Clear the command on dismissal, expiration, registration or confirmed deletion. Closing the dialog leaves the record intact.

Offer **Delete daemon** on each row. Pin the confirmation to the full ID and show the name alongside it because names can repeat and filters can reorder the view. Explain the permanent loss of access and the local files and service that remain. Send one request on confirmation. Keep the row on failure and show an error. If the ID is already gone or the response is lost, refresh the snapshot to reconcile the view.

If another client deletes a pending record, clear its open command and any replacement guidance. The creation response can arrive before the first snapshot containing the ID. Treat absence as deletion only after observing that ID in a prior snapshot or confirming it with a fresh detail lookup returning `daemon_not_found`.

Bundle the CLI with `vp pack` into `dist/index.mjs`, then build browser assets with `vp build` into `dist/client`. Limit client output cleaning to its own directory. Resolve packaged assets relative to the installed entry point so npm and Docker work from arbitrary working directories. Use a Vite development proxy for the management API, including SSE. Keep the WSS listener independent of browser development and hot reload.

## Risks / Trade-offs

- **Unauthenticated access** → Limit network reachability, document the trust boundary and keep daemon authentication independent. Browser origin checks cannot protect a listener reachable by untrusted clients.
- **Reusing a retired host** → The saved configuration pins the deleted ID. Document how to stop the daemon and set aside that configuration before enrolling under a new ID. Recommend revocation when operators intend to restore the original record.
- **Lost creation response** → Never automatically repeat a POST with an uncertain result. Refresh the list and direct the operator to `gateway reconnect <id> run|setup` for a replacement. A read cannot recover the original token.
- **Sensitive command disclosure** → Exclude creation results from logs, browser storage, shared caches and event payloads. Use [non-cacheable responses](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html#security-headers) and avoid embedding third-party scripts in the dashboard.
- **Full snapshots grow with the fleet** → Serialize once per change and disconnect stalled subscribers with bounded buffering. A reconnect starts with current data.
- **Management port collision** → Fail startup clearly with the affected listener and the port option to change. Check the chosen port before upgrading.

## Migration Plan

1. Build and verify the npm package and image with their local web assets. Test the default management bind and an explicitly mapped container port.
2. Replace the gateway while preserving its existing data directory, TLS configuration and WSS URL. Confirm that existing daemons re-register and both the CLI and dashboard show the same IDs.
3. To roll back, restore the previous gateway package or image and remove management-only options and port mappings. The SQLite schema and surviving credentials remain compatible. Rolling back the software cannot recover deleted records.
