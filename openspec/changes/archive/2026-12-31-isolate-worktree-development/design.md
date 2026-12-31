# Design

## Context

The current root `dev` script builds the daemon before launching `apps/gateway/src/dev.ts`. That entry point fixes both ports, takes the regular gateway lock and calls the same command generator as `gateway serve --dev`. The latter intentionally requires a built daemon. The daemon derives storage and the real home together in `local.ts`, rejects endpoint changes during preflight and looks for loopback certificates under the account's gateway directory.

The [proposal](proposal.md) introduces an internal worktree environment. The existing enrollment exchange, key authentication, registration, backoff and dashboard events already provide the right connection semantics.

## Goals / Non-Goals

**Goals**

- Select state and connection information consistently from either application, even when the checkout path is long or the terminal starts elsewhere.
- Exercise the real protocol in both automatic and manual paths. Make a developer's first launch simple and credential recovery deliberate.

**Non-goals**

- Installing per-worktree OS services, migrating home data, changing the wire protocol or adding a public automatic enrollment API.
- Isolating external account credentials, package runner caches or remote services. Separate worktrees still need distinct Telegram bots if they poll concurrently.
- Restarting backend processes automatically on source edits. Dashboard hot updates continue to work.

## Decisions

### 1. Give each application a development entry point

Run the gateway and daemon TypeScript entry points with the existing Vite+ register hook. Resolve the real checkout root from the entry module. Share development path and local message definitions in a private TypeScript workspace package with source exports. Keep those imports in development entry points and inject the required paths and callbacks into reusable application code.

`pnpm dev` delegates to `dev:gateway`. Startup prints the worktree path, live dashboard URL, actual daemon endpoint and a token-free `pnpm dev:daemon` hint for a second terminal in that root. Print this only after startup succeeds. Preserve the built CLI's `developmentDaemon()` path and version-pinned npm commands. Reusing the bundled entry would require rebuilding after edits and would expose service commands to the local launcher.

### 2. Scope private files and locks to the checkout

Use the following layout. The path identifies the worktree even for a detached HEAD or two checkouts with identical directory names.

```text
.dev/
  gateway/             gateway.db, telegram.key, owner.lock, preferred ports, public leaf
  daemon/              default config, locks, logs, runtime files, binaries and bindings
  manual/<daemon-id>/  the same daemon layout for each manual record
```

Derive every daemon path from its selected storage root while retaining the actual account UID, name and home. This keeps local discovery and child program authentication working. A global `HOME` override would change child behavior and would miss code that uses `userInfo()`. Validate IDs before using them as path components.

Create private directories with mode 0700 and private files with 0600. Validate ownership and reject unsafe links or permissions before use. Ignore `/.dev/` in Git. Deny access to the entire tree through both Vite servers, including filesystem URLs, imports and aliases, preserve existing Vite exclusions and exclude it from watching. Git ignore alone does not control HTTP access.

Use a short owner-only directory under a fixed local temporary root for development Unix sockets, keyed by UID and a stable digest of the canonical worktree path and daemon profile. Give the gateway admin socket its own scope. Validate ownership, type, permissions and byte lengths on macOS and Linux. Keep durable locks in the corresponding state directories. Only the lock holder may remove a stale socket for that scope. Close listeners and clean up before releasing ownership. This avoids placing a long checkout prefix in `admin.sock`, `status.sock` and `runtimes.sock`.

### 3. Publish live addresses through the private gateway socket

Separate worktree ownership from administrative request handling in `administer`. Acquire ownership before modifying shared files. Attempt the last successful ports or the initial preferences 8080 and 8444 on `127.0.0.1`. On an address-in-use error, let the OS bind an available port on that listener. Keep the listener open. A separate probe followed by a bind would race concurrent starts. Retain strict failures for explicitly configured regular listeners.

Build the WSS URL from the actual bound address before creating commands and sharing the public leaf certificate. Attach the dashboard and HMR to the bound management server. Publish readiness through a worktree-only admin operation once both listeners and Vite are ready. Return the canonical root, management URL, WSS URL and the current public certificate identity. Save only port preferences for the next launch. Treat the live socket as authoritative because a file can survive a crash. Withdraw readiness and clean up acquired resources on startup failure and shutdown.

For `dev:ui`, preserve an explicit `GATEWAY_MANAGEMENT_URL`. Otherwise resolve the local management target through the same socket, including after a gateway restart. Fail closed if it disappears. A fixed proxy target can route one checkout's edits to another.

### 4. Enroll the default daemon lazily

```text
dev:daemon  -->  acquire default daemon lock
            -->  read private config and contact this worktree's admin socket
                 +-- first use  --> provision default ID and single-use token
                 |              --> verified WSS enrollment --> save ID and key
                 +-- saved ID   --> reuse credentials
            -->  verified WSS authentication and registration
```

Validate storage and acquire the existing command and instance locks before provisioning. Without a local gateway on first use, exit with the exact startup hint. Do not select any account-wide or port-based fallback.

Add a typed private operation to the development admin adapter. Reserve one default record by ID in the worktree database atomically with initial token issuance. Use a display name such as `Local` only for presentation. Reuse the store's token generation, expiry and event notifications. Deliver the ID and token in memory over the private socket. Parsing a shell command would couple enrollment to quoting and could leak a secret to logs.

Use the expected ID in the existing WSS exchange, persist only the normal credentials and wait for registration before reporting online. With saved credentials skip issuance entirely. A lost enrollment response, missing key for a known record or explicit rejection requires recovery for that ID. A retry must identify the existing record without minting another token. Offer `pnpm dev:gateway reconnect <id> run` through the same private socket. If the record was deleted, explain how to clear the retired local binding explicitly. Never infer ownership by matching a name or silently undo revocation.

### 5. Resolve trust again on every WSS connection

Inject a development endpoint resolver into enrollment and the daemon connection loop. At every attempt validate the live worktree, loopback address, endpoint path and current public leaf from the private gateway directory. Check the advertised certificate identity, exact peer leaf, validity and hostname before sending credentials. Keep the private TLS key in memory. Treat missing or stale connection information as temporary during reconnect and use the existing bounded backoff.

The saved development URL records the last successful endpoint. Allow a new port only through this resolver, update the saved URL after successful registration and keep the same ID and key. Never look up the account's certificate in this path. A fixed CA passed once to `launch` would fail when the certificate rotates. The regular daemon retains its existing endpoint equality check, certificate lookup and rejection handling.

### 6. Keep manual onboarding independent

Generate manual foreground commands on the gateway for both creation and replacement. A representative command is shown below.

```sh
pnpm --silent --dir '<worktree>' dev:daemon --url '<current-wss-url>' --token '<single-use-token>' --id '<daemon-id>'
```

Shell-quote all values. The absolute directory makes copying across terminals reliable. The ID selects an independent manual directory and supplies the expected ID for redemption. Use the existing owner checks, locking, token validation and foreground loop. Verify the supplied URL against the live gateway before exchange. Reject partial, repeated or conflicting arguments without entering automatic mode. A replacement for the reserved default ID must select the default storage explicitly and require its lock. An ordinary manual record cannot write there.

Support `pnpm dev:daemon --id <id>` to resume an enrolled manual daemon and route `runtimes` operations through the same profile selector, including offline use. The argument-free command always selects the default. Route development gateway administration such as `create` and `reconnect` through the checkout's socket. The existing bare `gateway reconnect` would address the account's gateway.

The distributed v1 contract accepts both launch modes. Model the internal foreground-only server as an explicit launch policy passed at startup. Restrict its creation validator and local OpenAPI schema together. Let the development dashboard determine available modes from that server's documented creation schema, including when proxied by `dev:ui`. Adapt expiry and uncertain-result instructions to the target. Avoid inferring capabilities from the port or a browser build flag. The regular gateway and built `serve --dev` continue to accept both modes. Installing an OS service from the worktree would compete for the account's service identity.

## Risks / Trade-offs

- [Sensitive files live beside source] → Protect storage, keep it out of Git and Vite, and test direct and transformed file requests. Treat worktrees and programs running under this account as trusted.
- [Manual commands include a short-lived secret] → Keep the existing one-time display and expiry, suppress package-script echo and document private terminal use. The automatic path never passes a token in process arguments.
- [Concurrent startup or abrupt shutdown] → Gate socket cleanup and provisioning on ownership. Exercise simultaneous binds, duplicate launches, stale sockets and retry after partial failure.
- [A developer expects the old home database] → Print the selected checkout and document the clean first start, service test path and explicit reset.

## Migration Plan

1. After updating a checkout, install dependencies with the frozen lockfile. Start the new commands in separate terminals. No installed data is imported, moved or deleted.
2. To reset one development environment, stop all its processes and remove only that worktree's `.dev/`. This discards its database, identities, runtime installations and local secrets.
3. To roll back, stop the worktree processes and return to the previous scripts. The previous home-based state remains available. The old launcher again requires exclusive access to its fixed ports and account state.
