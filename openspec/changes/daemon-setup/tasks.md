# Tasks

## 1. Workspace and shared protocol

- [ ] 1.1 Add Node entry points for `apps/gateway` and `apps/daemon` and a shared `packages/protocol` library. Configure Vite+ builds and verify `pnpm install --frozen-lockfile` and `pnpm build` from the root with the release age policy intact.
- [ ] 1.2 Define the v1 subprotocol, JSON-RPC envelopes, enrollment, authentication, registration and error schemas. Add `vite-plus/test` fixtures that round-trip valid requests and reject malformed parameters, IDs and incompatible versions.
- [ ] 1.3 Update `docs/architecture.md` to distinguish enrollment from registration, describe system services and local headers, and assign workspace selection to the gateway. Check the component table, session flow and protocol section agree on an existing absolute `cwd` and contain no daemon workspace registration.

## 2. Gateway provisioning and credentials

- [ ] 2.1 Implement persistent daemon records and credential digests in `apps/gateway`. Test that names, IDs, first registration and revocations survive a database reopen and no plaintext secrets are stored.
- [ ] 2.2 Implement token issuance, atomic redemption, rotation and revocation. Test expiry with a controlled clock, simultaneous exchanges, replay after restart, superseded tokens and mismatched expected IDs. Verify exactly one valid key survives rotation.
- [ ] 2.3 Expose create, status, reconnect and revoke through the local gateway CLI and private socket. Test account access, stable IDs, one-time output of the quoted setup command, public URL path preservation and redacted status.
- [ ] 2.4 Use the public-docs skill to update `public-docs/overview.md` and add `public-docs/daemon-setup.md` covering provisioning, command copying, identity and revocation. Check the link and compare the examples with gateway CLI output.

## 3. Live gateway connection

- [ ] 3.1 Implement the gateway WSS endpoint and version checks. Test time, size and rate limits, out-of-order registration, wrong credential types and ID mismatches. Verify only successful registration marks a daemon online.
- [ ] 3.2 Track active sockets and credential generations. Test silent loss, delayed close, gateway restart, replacement during authentication and explicit revocation. Confirm old sockets lose access without clearing a newer registration.
- [ ] 3.3 Implement shared host connection options for enrollment and runtime. Exercise a local TLS proxy with multiple headers, embedded colons and `Authorization`. Test invalid and reserved headers, untrusted certificates, redirects and HTTP 401/403 without leaking values.
- [ ] 3.4 Implement service authentication, registration and reconnect with capped backoff. Test with a controlled clock that transient failures recover using saved credentials, all handshakes carry the local headers and a rejected key suspends retries.
- [ ] 3.5 Use the public-docs skill to extend `public-docs/daemon-setup.md` with proxy examples, header exposure, connection states and recovery from rejection. Verify examples use placeholders and distinguish proxy errors from gateway failures.

## 4. Host installation and recovery

- [ ] 4.1 Package the daemon CLI and bundled runtime with an npm executable. Verify the packed artifact runs from a temporary installation and the staged runtime starts with the original package cache unavailable.
- [ ] 4.2 Implement `setup` argument validation and account, storage, platform, privilege and service preflight checks. Test denied elevation, root invocation, conflicting endpoints and simultaneous setup calls with a fake service manager. Verify failed checks consume no token.
- [ ] 4.3 Implement enrollment, expected-ID checks and atomic owner-only configuration writes. Test file modes, same-endpoint header reuse and replacement, unchanged settings on rejection, and recovery instructions after lost responses or failed writes.
- [ ] 4.4 Implement per-user runtime exclusion, live local status and sanitized logging. Test concurrent foreground and service starts, stale status after a crash, separate user accounts and remote errors containing secret values.
- [ ] 4.5 Use the public-docs skill to update `public-docs/daemon-setup.md` with host prerequisites, one-command installation, saved files and token-free repair. Verify each failure example points to the correct retry or replacement procedure.

## 5. System services and operator controls

- [ ] 5.1 Implement the macOS system LaunchDaemon adapter. Test the UID-scoped label, root-owned plist, `UserName`, absolute paths, escaping, startup and explicit stop with captured service commands.
- [ ] 5.2 Implement the Linux systemd system service adapter. Test the UID-scoped unit, `User=`, boot target, restart policy and start/stop behavior. Verify neither adapter passes secrets to privileged calls or service definitions.
- [ ] 5.3 Connect setup to service installation and registration readiness. Test a fresh start, failure after key persistence, token-free retry, replacement and timeout. Verify a stale process cannot satisfy a new installation's readiness check.
- [ ] 5.4 Implement `status`, `logs`, `start`, `stop`, `restart`, `run` and `uninstall`. Test offline controls, explicit stops, foreground conflicts, retained configuration and isolation from other users.
- [ ] 5.5 Use the public-docs skill to complete `public-docs/daemon-setup.md` with OS privilege prompts, login-independent startup, macOS credential limitations, diagnostics, uninstall and retained files. Compare the command list with CLI help.

## 6. End-to-end verification

- [ ] 6.1 Exercise a packed CLI and real gateway through a test reverse proxy. Verify pending to online to offline transitions, proxy headers after reconnect, key replacement under the original ID and redaction in both applications.
- [ ] 6.2 On disposable macOS and Linux systemd hosts, install over SSH, close the last session and reboot. Verify registration before interactive login, the non-root runtime UID, crash recovery and removal of automatic startup after uninstall.
- [ ] 6.3 Run `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec openspec validate daemon-setup --strict` from the root and resolve any failures.
