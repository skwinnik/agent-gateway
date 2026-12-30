# Design

## Context

The three components in [the architecture](../../../docs/architecture.md) have no implementation or existing wire contract. See [the proposal](proposal.md) for the operator workflow. This design assumes one gateway process owns the active connections and durable daemon records.

## Goals / Non-Goals

**Goals**

- Separate the authority to install a service, enroll a host and maintain a live connection. A failed step must give the operator a specific way to recover.
- Use one runtime and one saved identity for foreground execution in a terminal or container and for a background service. Keep the installed process independent of the SSH session, interactive shell and npm cache.
- Make the first gateway and daemon testable together without Telegram, a model provider or an existing agent.

**Non-goals**

- A management UI, public administration API, automatic upgrades, named instances or gateway clustering.
- Building or publishing a project Docker image.
- Agent discovery, ACP, MCP, turns and replay. No workspace registry or checkout. A future session command carries a gateway-selected absolute `cwd` for an existing accessible directory. Directory validation belongs to session startup.

## Decisions

Write all project code in TypeScript, including applications, CLIs, shared packages, tests, helper scripts and configuration written as code. JavaScript is allowed only as generated build output. Document this rule in the root `AGENTS.md`.

Use a shared TypeScript configuration with `strict: true` so both applications and the protocol library check the same message types under the same rules. Include root tooling in `pnpm check`.

### 1. Provision the identity on the gateway

Expose create, status, reconnect and revoke operations to the gateway operator. With no existing administration surface, use a local gateway CLI backed by a private Unix socket owned by the gateway account. This keeps provisioning off the public daemon endpoint. A future UI can call the same operations.

Create the ID before contacting the host. On creation or reconnect, emit one shell-quoted command for the selected mode using the configured public WSS URL, including any proxy path. The choice of command belongs to the operator. It does not change the gateway record or credential type. The examples below use a proposed package name.

```sh
# Try the daemon in the terminal.
npx -y @agent-gateway/daemon run --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>'

# After Ctrl+C, start it again with the same configuration.
npx -y @agent-gateway/daemon run

# After stopping the foreground process, install and start the service.
npx -y @agent-gateway/daemon setup
```

For direct installation the gateway emits the following command. Either mode accepts repeated `--header` options supplied locally.

```sh
npx -y @agent-gateway/daemon setup --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>'
```

Use a local SQLite database for the first gateway. An in-memory registry would lose identity and revocation on restart. Store ID, display name, first registration time, current key digest and generation, and at most one pending token digest with an expiry. Track live sockets in memory. An absent socket means pending before first registration and offline thereafter.

Generate independent opaque random tokens and keys with the platform's secure random generator. Store only digests of these high-entropy values on the gateway. Use a 15-minute setup token lifetime as a proposed default. A key lasts until replacement or revocation. Issuing a fresh token supersedes any pending token and leaves the active key usable until redemption.

### 2. Separate enrollment from each runtime connection

Define JSON-RPC 2.0 messages and runtime validation in `packages/protocol`. Negotiate `agent-gateway.v1` during the WSS upgrade. Use the same endpoint and transport for both connections to avoid a second proxy route. Keep daemon credentials in messages so proxies can use HTTP `Authorization` independently.

| Caller                        | Method            | Parameters                                                   | Result                                               |
| ----------------------------- | ----------------- | ------------------------------------------------------------ | ---------------------------------------------------- |
| `run` or `setup` with a token | `daemon.enroll`   | `token`, optional `expectedDaemonId` for an existing binding | `daemonId`, `key`                                    |
| Daemon in either mode         | `daemon.auth`     | `daemonId`, `key`                                            | Confirmed `daemonId`                                 |
| Authenticated daemon          | `daemon.register` | Daemon software version and OS                               | Registration acknowledgment for the authenticated ID |

Bound unauthenticated connection time, message size and request rate. Check request shape, state and ID before any mutation. Return stable error categories for invalid enrollment, identity mismatch, rejected key, protocol errors and temporary failures. Never log raw messages, keys, header values or remote error bodies. See [OWASP WebSocket guidance](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html).

In one transaction, check the token digest, expiry and expected ID, consume the token, advance the credential generation and install the new key digest. Exactly one redemption can commit. Invalidate sockets for the previous generation and return the key once, then close the enrollment socket. Explicit revocation clears both digests, advances the generation and disconnects the host. Serialize registration and invalidation per record and recheck the authenticated generation at registration to cover a rotation racing with login.

Registration replaces the current socket for that ID. A close callback can clear only its own entry. Use WebSocket ping/pong deadlines to detect a silent disconnect. Reconnect with jittered exponential backoff capped at 60 seconds, reset on successful registration. For a definitive key rejection keep the process alive in an action-required state until credentials change or the operator restarts it. Exiting repeatedly would trigger the service manager's restart policy.

### 3. Treat headers as local connection settings

Parse each optional `--header` at its first colon. Validate the HTTP name and value, disallow duplicate names ignoring case, line breaks, routing and upgrade fields, `Content-Length` and `Transfer-Encoding`. Use a client with custom [opening handshake headers](https://www.rfc-editor.org/rfc/rfc6455.html#section-4.1), verified TLS and redirects disabled. Reject URL user information and fragments. Use identical connection options for enrollment, startup and reconnect in both modes.

The gateway does not collect proxy settings or put them in the generated command. Proxies can forward headers upstream, so exclude them from gateway diagnostics too. For the same endpoint, reuse saved headers when omitted and replace the set when supplied. Never inherit them across endpoints.

### 4. Share enrollment across launch modes

Serialize local launches for the invoking account. Both commands check the platform, non-root account, endpoint, flags, saved binding, private storage and conflicting processes. Reject a concurrent foreground run or a conflict between launch modes before redeeming a token. Only `setup` checks the service manager and installed runtime prerequisites. Verify the GUI domain and writable LaunchAgents directory on macOS. Check elevation on Linux only.

With an explicit token, exchange it once and atomically save the result as described below. Otherwise load the saved configuration, or explain how to obtain a command if it is missing. Starting a new process always requires authentication and registration. Changing modes never requires new enrollment.

- `run` starts the packaged runtime directly in the foreground as the current user and never calls the service manager.
- `setup` installs the runtime and starts it under OS supervision. Both paths use the same credentials, local headers, connection logic, diagnostics and per-user runtime lock.

#### Foreground execution in a container

Use the same `run` path with or without a TTY. Read configuration from arguments and disk. Leave stdin unused so EOF has no effect on the process lifetime. If required inputs are missing, print a diagnostic and exit unsuccessfully. Send line-oriented operational logs to stdout and errors to stderr through the same secret redaction as service logs.

Run the packaged CLI directly as the container's main process under a non-root account. Mount a writable, private volume at that account's `~/.agent-gateway/`. Supply the URL, token and optional headers on first enrollment. Start replacement containers with `run` alone and the same volume so they reuse the key without replaying the single-use token.

Handle `SIGINT` and `SIGTERM` in the foreground process. Enter the stopping state before cancelling timers and closing the socket so a late disconnect cannot schedule another connection. Release the instance lock and exit, leaving the saved configuration intact.

### 5. Install a stable runtime with minimal privilege

Ship one npm package from `apps/daemon` containing the CLI and bundled runtime. A separate supervisor and release store would introduce a second update lifecycle. Stage the runtime under `~/.agent-gateway/bin/` and use absolute paths to Node and the installed entry point. Resolve the real invoking UID, home and account from the OS. Set a predictable working directory, HOME and PATH. Never depend on a shell profile.

Run npm, networking, config writes and the daemon as the installing user. Use elevation only for narrowly scoped Linux service operations with fixed destinations and validated account data. Escape both service definitions and keep credentials out of privileged arguments, environment and service files.

| Platform | Service definition                                                                              | Startup and recovery                                                                             |
| -------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| macOS    | User-owned `~/Library/LaunchAgents/com.agent-gateway.daemon.plist`                              | Bootstrap in `gui/<uid>`, use `RunAtLoad` and `KeepAlive`. Boot out for an explicit stop.        |
| Linux    | Root-owned `/etc/systemd/system/agent-gateway-daemon@<uid>.service`, `User=` set to the account | Reload systemd, enable for `multi-user.target` and start. Use `Restart=on-failure` with a delay. |

The LaunchAgent inherits the user's identity from the GUI domain. Use the same domain over SSH and from a terminal. No macOS command invokes sudo or writes system files. Closing SSH leaves an active graphical session alone. Desktop logout ends the agent and the next graphical login loads the plist. Linux keeps UID-scoped system services that survive logout and start at boot.

Use a single exclusive runtime lock per account shared by foreground and supervised execution. A private local status socket reports the live process, ID, connection state and last safe error. Check the manager separately to distinguish stopped from disconnected. Avoid treating a stale PID or an old connection as proof of readiness.

References include [Apple's service lifecycle](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html), [systemd user identity](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#User/Group%20Identity) and [restart policy](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#Restart=).

### 6. Persist before starting and make recovery explicit

Use an owner-only directory (`0700`). After enrollment, both commands atomically replace `~/.agent-gateway/config.json` via a private temporary file (`0600`) containing the daemon ID, endpoint, key and headers. Discard the setup token. A foreground run reports online after registration and continues running. Only `setup` waits up to 30 seconds for the installed process to confirm registration before returning to the shell.

| Failure or operation                       | Recovery                                                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Preflight or upgrade rejected              | Correct the prerequisite or header. No token exchange took place.                                                                                                  |
| Exchange response lost or key write failed | Request a fresh command for the same record. Automatic replay could reuse a consumed token.                                                                        |
| Saved key, incomplete installation         | Run `setup` with no token to repair the service from disk. A healthy installation needs no restart.                                                                |
| Registration deadline elapsed              | Report local state, point to `status` and `logs`, and leave transient recovery running.                                                                            |
| Key replaced on the same host              | Verify the expected ID before redemption, persist the new key and launch in the selected mode.                                                                     |
| Local uninstall                            | Stop and remove the service and installed runtime. Retain private configuration and logs for recovery, report their paths and explain separate gateway revocation. |

## Risks / Trade-offs

- **Command history and process visibility** → The setup token expires quickly. Operator-supplied headers may contain long-lived secrets. Document exposure in shell history and process listings and use placeholders in examples.
- **Service environment differs from an SSH shell** → Check Node and the home directory at installation. Linux needs those files at boot. On macOS, explain that setup requires a graphical login and recommend foreground execution for SSH-only sessions. Online status measures connectivity only.
- **Service installation can fail after rotation** → Preflight first and retain the saved replacement key for repair. Never reactivate an invalidated key.
- **One gateway process owns availability** → Rebuild status from new registrations after restart. Distributed coordination is outside this release.

## Migration Plan

There are no existing daemon records or services to migrate. Deploy the gateway with its store and public WSS endpoint first. Exercise both launch modes against a test gateway on both platforms before making the commands available to operators. For rollback, stop new enrollment, revoke affected credentials, stop foreground processes, uninstall host services and preserve the gateway database so identities and revocations survive redeployment.
