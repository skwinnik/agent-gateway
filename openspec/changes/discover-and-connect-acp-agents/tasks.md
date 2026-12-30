# Tasks

## 1. Host configuration and discovery

- [x] 1.1 Add private agent storage and validation in `apps/daemon`. Test absent, malformed, duplicate-key, foreign-owned, linked and valid hand-written files, including multiple profiles per executable. Confirm invalid files leave registration and `config.json` untouched.
- [x] 1.2 Implement revision checks, locked atomic writes and single-ID removal. Test stale edits before and during a check, overlapping writers, recovery after a failed write, file permissions and immediate visibility of manual edits.
- [x] 1.3 Resolve detected and custom commands with literal arguments and environment settings. Test Hermes, OpenCode, Codex and Claude adapters, base CLI hints, duplicate paths, rescans and restricted service PATH. Assert no scan launches a process or requires a network.
- [x] 1.4 Use the public-docs skill to add `public-docs/agents.md` with the file format, ownership, ID rules, discovery paths and a custom profile. Validate the example with the configuration reader.

## 2. Registry selection and preparation

- [x] 2.1 Fetch and validate the official stable catalog on demand. Test a catalog larger than 4 KiB, unsupported entries, missing prerequisites, offline behavior and changed selections. Confirm browsing fetches no agent assets.
- [x] 2.2 Resolve pinned `npx` and `uvx` invocations. Test scoped npm names, Python pins, entry versions, distribution arguments and environment, missing runners and unsupported references with controlled runner fixtures.
- [x] 2.3 Select the binary target and implement bounded HTTPS downloads with optional digest verification. Test macOS and Linux on arm64 and x64, Linux libc variants, unavailable targets, missing digests, mismatches and interrupted downloads.
- [x] 2.4 Support the Registry archive formats and raw binaries in private installation directories. Test nested commands, executable permissions, traversal, links, special files, oversized content and cleanup without modifying an existing installation.
- [x] 2.5 Use the public-docs skill to extend `public-docs/agents.md` with Registry sources, version selection, runner caching, prerequisites, binary storage and removal behavior. Check examples against the distribution fixtures.

## 3. ACP v1 verification and host operations

- [x] 3.1 Add the official stable ACP TypeScript SDK and required runtime libraries to the daemon bundle. Verify the frozen lockfile with the 24-hour minimum release age intact and confirm a standalone staged entry loads without workspace dependencies.
- [x] 3.2 Implement the stdio client and safe result projection. Use a TypeScript child fixture to assert the exact v1 initialization exchange, optional capabilities, split UTF-8 frames, stderr isolation, wrong IDs, incompatible versions, malformed data and `auth_required`. Verify no subsequent ACP methods are sent.
- [x] 3.3 Bound input, deadlines and process lifetime. Test early exit, output overflow, cancellation, signal shutdown and a child ignoring EOF with a helper process. Confirm all owned pipes, timers and processes are released.
- [x] 3.4 Compose the shared host operations. Test explicit add and replacement through each source, check by saved ID, stale revision after initialization, failed installation cleanup, redacted results and no automatic execution at startup or on file changes.
- [x] 3.5 Use the public-docs skill to explain compatibility results, failure recovery and user-managed provider access in `public-docs/agents.md`. Verify the documented outcomes with the child fixture.

## 4. Local wizard and service access

- [x] 4.1 Add the private agent socket and direct execution when stopped. Verify owner permissions, runtime lock races, service context, disconnection from the gateway, cleanup and compatibility with existing status readers.
- [x] 4.2 Implement `agents configure` and help output. Test all three sources, rescan, prerequisite messages, custom arguments, environment entry, explicit review, cancellation and replacement. Confirm `run` and `setup` never enter the wizard.
- [x] 4.3 Implement `agents list`, `agents check [id]` and `agents remove <id>`. Test before enrollment and without a TTY, including mixed check results, actionable exit codes and preservation of other entries and installed files.
- [x] 4.4 Use the public-docs skill to document the CLI wizard and commands in `public-docs/agents.md` and service and container execution contexts in `public-docs/daemon-setup.md`. Run the examples with a temporary account directory and compare the reported context.

## 5. Registered daemon requests

- [x] 5.1 Define the extended subprotocol, typed agent requests, results, errors and limits in `packages/protocol`. Round-trip every operation and reject malformed fields, unexpected launch overrides and oversized messages. Keep existing enrollment and registration tests passing.
- [x] 5.2 Negotiate the runtime extension in `apps/daemon` and `apps/gateway`. Test both legacy peer combinations, the first request immediately after registration, rejection before acknowledgment and no agent-related calls on legacy connections.
- [x] 5.3 Connect the gateway's live registrations to the daemon dispatcher. Exercise concurrent requests with reordered replies, large catalogs, limits, timeouts, heartbeats, replacement, revocation and shutdown. Assert late responses are ignored and reconnects never replay work.
- [x] 5.4 Update `docs/architecture.md` and use the public-docs skill to update `public-docs/daemon-setup.md` with negotiation, proxy forwarding and mixed-version behavior. Verify both subprotocols through the documented connection flow.

## 6. Public management API

- [x] 6.1 Add the seven nested HTTP operations from `system/agent-management-api` to the management contract and router. Test each response, path, input limit, revision requirement and error category with independent HTTP requests. Retain the existing daemon detail and event behavior.
- [x] 6.2 Extend the generated OpenAPI document, interactive reference and typed client. Check all operations against live responses, including the three input variants, revision query parameter, source fingerprints, redaction and uncertain outcomes.
- [x] 6.3 Update the management warning for host execution privileges. Test loopback Host and Origin checks, an authenticating proxy's upstream request shape, and absence of agent settings in browser events, gateway storage and logs.
- [x] 6.4 Use the public-docs skill to extend `public-docs/management-api.md` with the trust boundary, proxy setup, discovery, add, check, replace, conflict recovery and removal examples. Run the examples against a connected test host.

## 7. Dashboard wizard

- [x] 7.1 Add a per-daemon Agents view to the existing dashboard. Test duplicate daemon names, empty and populated lists, loading, failures, pending, unsupported and offline hosts, reconnect refresh and switching between hosts during requests.
- [x] 7.2 Add Detected, ACP Registry and Custom flows with review before execution. Test rescans, missing tools, changed selections, digest notices, masked environment fields, keyboard navigation, cancellation and duplicate-submit prevention.
- [x] 7.3 Wire check, check-all, explicit replacement and removal through the typed client. Test per-ID outcomes, stale revisions, lost replies and clearing outdated results. Verify narrow and desktop layouts in a browser.
- [x] 7.4 Use the public-docs skill to link the workflows from `public-docs/overview.md` and walk through the dashboard in `public-docs/agents.md`. Verify labels and actions against the running UI.

## 8. End-to-end verification

- [x] 8.1 Exercise the packaged CLI before enrollment, then connect a daemon and manage the same IDs from the dashboard and an independent API client. Verify the host file, successful ACP handshake and cleanup across a staged service restart and a volume-backed container replacement.
- [x] 8.2 Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate discover-and-connect-acp-agents --strict` from the root and resolve failures.
