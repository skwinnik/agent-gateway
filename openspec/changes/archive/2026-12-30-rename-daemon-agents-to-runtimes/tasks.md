# Tasks

## 1. Domain language and shared contract

- [x] 1.1 Update `docs/architecture.md` throughout the diagrams, route examples, conversations, MCP grants and recovery flows. Verify that a Telegram bot account represents a channel, routes select Agents, and two Agents can share one `(daemonId, runtimeId)` with different workspaces and grants. Label future assistant features as planned.
- [x] 1.2 Rename the management module and exports in `packages/protocol` and update its adjacent tests. Exercise all seven `runtimes.*` methods, `runtimeId`, `runtimes`, `runtime_not_found` and the new extension. Reject legacy envelopes and verify unchanged ID rules, selection metadata, body limits and reply validation.
- [x] 1.3 Use the public-docs skill to update `public-docs/overview.md` with the definition of a saved runtime and the limits of an ACP check. Verify that the overview promises only available operations.

## 2. Daemon storage and local controls

- [x] 2.1 Move the daemon's launch management modules and tests to `runtimes`. Give the existing daemon connection loop a distinct name. Verify with service and lock tests that `runtime.lock` still excludes a second daemon while `runtimes.lock` protects configuration updates.
- [x] 2.2 Switch configuration, check cache, local socket and new binary installations to the paths in the design. Test missing, conflicting, unsafe and manually transferred files, unchanged and stale check results, preserved absolute paths, concurrent edits and private permissions. Verify that listing never executes a program or rewrites old files.
- [x] 2.3 Update discovery, installation, dispatch and ACP checks. Test detected, custom and Registry sources, cancellation and failed replacements. Check two runtime IDs against one ACP fixture and verify separate results with unchanged ACP fields and no exposed secrets.
- [x] 2.4 Replace the command group, help, wizard and diagnostics with `runtimes configure|list|check|remove`. Verify help, non-interactive commands, direct and socket modes, removal without uninstalling and rejection of the old command in CLI and wizard tests.
- [x] 2.5 Use the public-docs skill to move `public-docs/agents.md` to `public-docs/runtimes.md` and update `public-docs/daemon-setup.md` and overview links. Document the manual canary transfer before the first write, backup and rollback, private permissions, optional cache copy, retained binary paths, CLI examples, service and container accounts. Verify the steps on a disposable account with two IDs and an existing destination file.

## 3. Remote management and dashboard

- [x] 3.1 Update daemon and gateway WSS negotiation, dispatch and reply correlation. Test the new extension, enrollment, both mixed-version directions, registration before management, heartbeat, replacement, cancellation and no replay after disconnect. Verify an online base-only host returns `unsupported_daemon` for runtime operations.
- [x] 3.2 Use the public-docs skill to update the proxy and upgrade guidance in `public-docs/daemon-setup.md`. Check the advertised protocol names against the negotiation tests and explain when the daemon can be online while controls are unavailable.
- [x] 3.3 Update gateway routing, validation, the shared HTTP contract, typed client, OpenAPI and interactive examples. Test all seven runtime operations, revisions, safe errors and access checks. Verify retired paths and `agentId` requests cannot dispatch work, and existing daemon operations and SSE schemas remain unchanged.
- [x] 3.4 Rename dashboard components and labels across the daemon row, runtime list, wizard, review, checks, errors and removal. Update dashboard tests to verify the selected host, Runtime ID, saved status after refresh, unsupported peers and requests using only runtime paths.
- [x] 3.5 Use the public-docs skill to update `public-docs/management-api.md`, `public-docs/runtimes.md` and `public-docs/overview.md`. Include the canary client changes, endpoints, JSON fields, revisions, errors and dashboard steps. Verify all cross-links and compare the examples with the published OpenAPI operations.

## 4. Integration verification

- [x] 4.1 Exercise a disposable gateway and daemon with an ACP fixture. Add a runtime locally, list and check it remotely, replace it in the dashboard and remove it via HTTP. Verify the same ID and results locally across a restart, with no change to enrollment or other runtimes.
- [x] 4.2 Review remaining Agent and Bot references across active code, tests and docs. Confirm each describes a gateway assistant, external protocol, product or service name, messaging account, user data or explicit migration case. Verify no gateway assistant CRUD or execution feature was added.
- [x] 4.3 Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate rename-daemon-agents-to-runtimes --strict` from the repository root and verify each succeeds.
