# Tasks

## 1. Isolate worktree storage and process ownership

- [x] 1.1 Add a private TypeScript workspace package for development paths and local message types, wire it into both applications and refresh the lockfile without changing the release age policy. Verify `pnpm install --frozen-lockfile` succeeds and colocated tests distinguish worktrees with the same basename.
- [x] 1.2 Implement owner-only `.dev/` storage, add the root Git exclusion and validate the selected directories and IDs. Test unsafe permissions, links and invalid path components and confirm `git check-ignore .dev/daemon/config.json` succeeds.
- [x] 1.3 Separate the daemon's state directory from its real account home in `local.ts` and the CLI container. Test independent configs, locks, logs, runtime files, installations and session bindings, unchanged regular defaults and real home propagation to ACP children.
- [x] 1.4 Inject short private admin, status and runtime socket paths for development. Cover macOS and Linux byte limits, duplicate processes, stale sockets, failed startup and cleanup without disturbing another owner in colocated tests.
- [x] 1.5 Protect `.dev/` from Vite serving, transforms and file watching in both dashboard modes. Test project paths, filesystem URLs and transformed requests with sentinel content while confirming dashboard assets still load.

## 2. Start the worktree gateway and dashboard

- [x] 2.1 Update the root scripts and `apps/gateway/src/dev.ts` to run `dev:gateway` from source and keep `dev` as its alias. Verify both start without daemon build output, retain dashboard hot updates and print the worktree, live URLs and token-free `pnpm dev:daemon` hint only after readiness.
- [x] 2.2 Acquire the worktree lock before publishing state, bind available loopback ports and derive URLs and certificate names from the bound listeners. Test simultaneous starts, preferred port reuse, conflicts on either listener and cleanup after partial failure. Keep explicit regular listener failure tests passing.
- [x] 2.3 Expose active management and WSS addresses, worktree identity and certificate information through the private development admin socket. Test readiness, shutdown, stale state and absence of the operation on the regular gateway.
- [x] 2.4 Make `dev:ui` follow its worktree's management listener unless an explicit target is provided. Test target changes after restart, missing targets and `GATEWAY_MANAGEMENT_URL` without forwarding requests to a neighboring gateway.
- [x] 2.5 Update `README.md` and use the public-docs skill for `public-docs/daemon-setup.md` and `public-docs/management-api.md`. Verify examples use the printed dashboard URL, explain the alias and standalone UI, and document clean first use and a stopped-worktree reset.

## 3. Enroll and reconnect the default development daemon

- [x] 3.1 Add atomic default-record provisioning to the worktree store and private admin adapter. Test one-time issuance, same-name manual records, rollback, event delivery and retries after a lost response without additional records or token disclosure.
- [x] 3.2 Add the `pnpm dev:daemon` TypeScript foreground launcher. Validate storage and take its locks before requesting enrollment. Test a missing gateway, concurrent first starts, first registration, credential reuse, signal cleanup and absence of service calls or secrets in diagnostics.
- [x] 3.3 Resolve the worktree endpoint and pinned leaf for enrollment and each reconnect in the connection loop. Test a new port and certificate, an unrelated listener on the old port, invalid trust files, shutdown during backoff and unchanged regular endpoint checks.
- [x] 3.4 Handle uncertain enrollment, deleted records and rejected keys with explicit recovery guidance. Verify retries preserve credentials, never replay a token and never create or reauthorize a replacement automatically.
- [x] 3.5 Route local runtime commands through the selected development storage and sockets. Verify offline configuration, dashboard parity, independent check results and no fallback to home files using colocated tests.
- [x] 3.6 Update `docs/architecture.md` and use the public-docs skill for `public-docs/daemon-setup.md` and `public-docs/runtimes.md`. Verify the two-terminal example, reconnect behavior, credential recovery and local runtime paths against the development launchers.

## 4. Exercise manual onboarding from the dashboard

- [x] 4.1 Add the worktree foreground launch policy to gateway administration, creation validation and local OpenAPI generation. Test that `setup` fails before mutation only in worktree mode and that regular and built `serve --dev` gateways retain both modes.
- [x] 4.2 Generate shell-quoted manual commands targeting the checkout, actual WSS URL, token and expected daemon ID. Route `pnpm dev:gateway create` and `reconnect` to its admin socket. Test paths with spaces and apostrophes, replacement for the same ID, one-time disclosure and unchanged npm version pinning.
- [x] 4.3 Implement explicit manual enrollment, saved manual launch by ID and deliberate replacement for the reserved default ID. Test independent locks and runtime state, wrong URLs and IDs, malformed arguments, expired or reused tokens and no implicit automatic enrollment on errors.
- [x] 4.4 Update **Add daemon** and recovery instructions to follow the target gateway's available modes. Test copy, expiry, uncertain creation, deletion and registration of the intended ID with the default daemon already online, including the standalone UI.
- [x] 4.5 Use the public-docs skill to update `public-docs/daemon-setup.md`, `public-docs/management-api.md` and `public-docs/runtimes.md`. Verify the manual copy, resume, replacement and runtime examples target the correct ID and distinguish worktree use from testing services with the built gateway.

## 5. Verify the complete developer workflow

- [x] 5.1 Run the documented root commands in two fresh worktrees simultaneously under one OS account, including one long path. Verify distinct listeners, dashboard data, IDs, runtime settings and live updates with no changes to installed gateway or daemon state.
- [x] 5.2 Keep both pairs running, copy a manual command from one dashboard into a terminal in the other worktree and verify only the issuing gateway gains a second online ID. Stop and resume that manual daemon without affecting either default daemon.
- [x] 5.3 Restart one gateway with its previous ports occupied. Verify its running daemons reconnect under their original IDs. Stop and reset only that test worktree and verify the other pair retains its state and connection.
- [x] 5.4 Run `pnpm check`, `pnpm test` and `pnpm build` from the root and confirm all pass. Check that the built CLIs still run without the development workspace or its private state.
