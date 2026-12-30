# Tasks

## 1. Workspace and shared protocol

- [x] 1.1 Record the TypeScript policy in the root `AGENTS.md`. Verify it covers applications, CLIs, shared packages, tests, helper scripts and configuration written as code, and permits JavaScript only as generated build output.
- [x] 1.2 Add a shared TypeScript configuration with `strict: true` and verify that `pnpm check` covers `vite.config.ts` under the shared settings.
- [x] 1.3 Add TypeScript entry points for `apps/gateway` and `apps/daemon` and a shared TypeScript library in `packages/protocol`. Apply the shared strict settings to all three packages and configure Vite+ builds. Verify `pnpm install --frozen-lockfile`, `pnpm check` and `pnpm build` from the root with the release age policy intact.
- [x] 1.4 Define the v1 subprotocol, JSON-RPC envelopes, enrollment, authentication, registration and error schemas. Add `vite-plus/test` fixtures that round-trip valid requests and reject malformed parameters, IDs and incompatible versions.
- [x] 1.5 Update `docs/architecture.md` to distinguish enrollment from registration, describe foreground and service launches with shared credentials and local headers, and assign workspace selection to the gateway. Check both modes use the same connection protocol and the session flow refers to an existing absolute `cwd` without daemon workspace registration.

## 2. Gateway provisioning and credentials

- [x] 2.1 Implement persistent daemon records and credential digests in `apps/gateway`. Test that names, IDs, first registration and revocations survive a database reopen and no plaintext secrets are stored.
- [x] 2.2 Implement token issuance, atomic redemption, rotation and revocation. Test expiry with a controlled clock, simultaneous exchanges, replay after restart, superseded tokens and mismatched expected IDs. Verify exactly one valid key survives rotation.
- [x] 2.3 Expose create, status, reconnect and revoke through the local gateway CLI and private socket. Test account access, stable IDs, one-time output of the selected `run` or `setup` command, shell quoting, public URL path preservation and redacted status.
- [x] 2.4 Use the public-docs skill to update `public-docs/overview.md` and add `public-docs/daemon-setup.md` covering provisioning, choosing a launch mode, identity and revocation. Check the link and compare both command examples with gateway CLI output.

## 3. Live gateway connection

- [x] 3.1 Implement the gateway WSS endpoint and version checks. Test time, size and rate limits, out-of-order registration, wrong credential types and ID mismatches. Verify only successful registration marks a daemon online.
- [x] 3.2 Track active sockets and credential generations. Test silent loss, delayed close, gateway restart, replacement during authentication and explicit revocation. Confirm old sockets lose access without clearing a newer registration.
- [x] 3.3 Implement shared host connection options for enrollment and runtime. Exercise a local TLS proxy with multiple headers, embedded colons and `Authorization`. Test invalid and reserved headers, untrusted certificates, redirects and HTTP 401/403 without leaking values.
- [x] 3.4 Implement shared runtime authentication, registration and reconnect with capped backoff. Test both launch modes with a controlled clock. Verify transient failures recover using saved credentials, all handshakes carry the local headers and a rejected key suspends retries.
- [x] 3.5 Use the public-docs skill to extend `public-docs/daemon-setup.md` with proxy examples, header exposure, connection states and recovery from rejection. Verify examples use placeholders and distinguish proxy errors from gateway failures.

## 4. Shared configuration and foreground execution

- [x] 4.1 Package the daemon CLI and bundled runtime with an npm executable. Verify the packed artifact runs from a temporary installation and the staged runtime starts with the original package cache unavailable.
- [x] 4.2 Share argument, account, storage, platform and binding checks across commands. Only `setup` checks service support. Verify the macOS graphical session and LaunchAgents directory without sudo, and check elevation only on Linux. Test missing credentials, unavailable sessions, denied elevation, root invocation, conflicting endpoints and concurrent commands. Verify failed checks consume no token.
- [x] 4.3 Implement common enrollment, expected-ID checks and atomic owner-only configuration writes. Test both commands for identical saved fields and file modes, absence of the consumed token, header reuse and replacement, unchanged settings on rejection and recovery after lost responses or failed writes.
- [x] 4.4 Implement per-user runtime exclusion, live local status and sanitized logging. Test concurrent foreground and service starts, stale status after a crash, separate user accounts and remote errors containing secret values.
- [x] 4.5 Implement `run` with first-use enrollment and argument-free reuse. Spawn it without a TTY, service manager or elevation, with stdin closed and output piped. Verify it stays online, logs to stdout, reports errors to stderr and exits promptly with nonzero status on missing credentials. Check both streams for secret leakage.
- [x] 4.6 Handle `SIGINT` and `SIGTERM` in the foreground runtime. Test both signals while connected and during reconnect. Verify the process releases its connection and lock, makes no further attempts, leaves no background process and permits a second run from disk with only one token exchange.
- [x] 4.7 Use the public-docs skill to update `public-docs/daemon-setup.md` with the initial `run` command, Ctrl+C, container execution without a TTY, standard streams, signal handling and configuration volume reuse. Check that the restart example uses saved credentials without passing the consumed token again.

## 5. Background services and operator controls

- [x] 5.1 Implement the macOS user LaunchAgent. Verify user ownership, absolute paths, escaping, login startup, crash recovery settings and service controls in the correct GUI domain. Test removal and account isolation without sudo or system writes.
- [x] 5.2 Implement the Linux systemd system service adapter. Test the UID-scoped unit, `User=`, boot target, restart policy and start/stop behavior. Verify neither adapter passes secrets to privileged calls or service definitions.
- [x] 5.3 Connect `setup` to service installation and registration readiness. Test direct enrollment, installation from a stopped foreground run, failure after key persistence, token-free retry, replacement and timeout. Verify a stale process cannot satisfy a new installation's readiness check.
- [x] 5.4 Implement `status`, `logs`, `start`, `stop`, `restart` and `uninstall`. Test offline controls, foreground execution after explicit stop, retained configuration, and isolation from other users. Verify launching `run` never changes the service state.
- [x] 5.5 Use the public-docs skill to update `public-docs/overview.md` and `public-docs/daemon-setup.md`. Cover macOS login startup, SSH with and without a graphical session, Linux privileges and boot startup, direct installation, switching modes, diagnostics and retained files. Align `docs/architecture.md` and compare the command list with CLI help.

## 6. End-to-end verification

- [x] 6.1 Exercise a packed CLI and real gateway through a test reverse proxy. Enroll with `run`, stop, repeat `run` without arguments, stop and invoke `setup` without arguments. Verify one enrollment, unchanged ID and key, saved proxy headers after reconnect and accurate online and offline states. Then test explicit key replacement and redaction in both applications.
- [x] 6.2 Install over SSH and disconnect. On macOS verify a user LaunchAgent in an active graphical session without sudo. On Linux verify systemd registration after reboot before interactive login. Verify the non-root runtime UID, crash recovery and removal of automatic startup after uninstall on both platforms.
- [x] 6.3 Run the packed CLI as the main process in a non-root Linux test container without a TTY or open stdin. Verify registration and reconnect through captured logs, send `SIGTERM`, then replace the container with one using the same volume and `run` alone. Verify a clean exit and the same daemon ID, key and proxy headers without another enrollment.
- [x] 6.4 Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate daemon-setup --strict` from the root and resolve any failures.
