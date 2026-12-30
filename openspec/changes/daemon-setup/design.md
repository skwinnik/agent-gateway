# Design

## Context

The repository has a workspace, architecture and tooling tests. The three components in [the architecture](../../../docs/architecture.md) have no implementation or existing wire contract. See [the proposal](proposal.md) for the operator workflow. This design assumes one gateway process owns the active connections and durable daemon records.

## Goals / Non-Goals

**Goals**

- Separate the authority to install a service, enroll a host and maintain a live connection. A failed step must give the operator a specific way to recover.
- Keep the installed process independent of the SSH session, interactive shell and npm cache.
- Make the first gateway and daemon testable together without Telegram, a model provider or an existing agent.

**Non-goals**

- A management UI, public administration API, automatic upgrades, named instances or gateway clustering.
- Agent discovery, ACP, MCP, turns and replay. No workspace registry or checkout. A future session command carries a gateway-selected absolute `cwd` for an existing accessible directory. Directory validation belongs to session startup.

## Decisions

### 1. Provision the identity on the gateway

Expose create, status, reconnect and revoke operations to the gateway operator. With no existing administration surface, use a local gateway CLI backed by a private Unix socket owned by the gateway account. This keeps provisioning off the public daemon endpoint. A future UI can call the same operations.

Create the ID before contacting the host. Emit a shell-quoted command once using the configured public WSS URL, including any proxy path. The registry name below is a proposed package name.

```sh
npx -y @agent-gateway/daemon setup --url 'wss://gateway.example.com/daemon/ws' --token '<setup-token>'
```

Use a local SQLite database for the first gateway. An in-memory registry would lose identity and revocation on restart. Store ID, display name, first registration time, current key digest and generation, and at most one pending token digest with an expiry. Track live sockets in memory. An absent socket means pending before first registration and offline thereafter.

Generate independent opaque random tokens and keys with the platform's secure random generator. Store only digests of these high-entropy values on the gateway. Use a 15-minute setup token lifetime as a proposed default. A key lasts until replacement or revocation. A fresh setup command supersedes any pending token. Issuing it leaves the active key usable until redemption.

### 2. Separate enrollment from the live service connection

Define JSON-RPC 2.0 messages and runtime validation in `packages/protocol`. Negotiate `agent-gateway.v1` during the WSS upgrade. Use the same endpoint and transport for both connections to avoid a second proxy route. Keep daemon credentials in messages so proxies can use HTTP `Authorization` independently.

| Caller                | Method            | Parameters                                                   | Result                                               |
| --------------------- | ----------------- | ------------------------------------------------------------ | ---------------------------------------------------- |
| Setup                 | `daemon.enroll`   | `token`, optional `expectedDaemonId` for an existing binding | `daemonId`, `key`                                    |
| Service               | `daemon.auth`     | `daemonId`, `key`                                            | Confirmed `daemonId`                                 |
| Authenticated service | `daemon.register` | Daemon software version and OS                               | Registration acknowledgment for the authenticated ID |

Bound unauthenticated connection time, message size and request rate. Check request shape, state and ID before any mutation. Return stable error categories for invalid enrollment, identity mismatch, rejected key, protocol errors and temporary failures. Never log raw messages, keys, header values or remote error bodies. See [OWASP WebSocket guidance](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html).

In one transaction, check the token digest, expiry and expected ID, consume the token, advance the credential generation and install the new key digest. Exactly one redemption can commit. Invalidate sockets for the previous generation and return the key once, then close the enrollment socket. Explicit revocation clears both digests, advances the generation and disconnects the host. Serialize registration and invalidation per record and recheck the authenticated generation at registration to cover a rotation racing with login.

Registration replaces the current socket for that ID. A close callback can clear only its own entry. Use WebSocket ping/pong deadlines to detect a silent disconnect. Reconnect with jittered exponential backoff capped at 60 seconds, reset on successful registration. For a definitive key rejection keep the process alive in an action-required state until credentials change or the operator restarts it. Exiting repeatedly would trigger the service manager's restart policy.

### 3. Treat headers as local connection settings

Parse each optional `--header` at its first colon. Validate the HTTP name and value, disallow duplicate names ignoring case, line breaks, routing and upgrade fields, `Content-Length` and `Transfer-Encoding`. Use a client with custom [opening handshake headers](https://www.rfc-editor.org/rfc/rfc6455.html#section-4.1), verified TLS and redirects disabled. Reject URL user information and fragments. Use identical connection options for enrollment and service startup.

The gateway does not collect proxy settings or put them in the generated command. Proxies can forward headers upstream, so exclude them from gateway diagnostics too. For the same endpoint, reuse saved headers when omitted and replace the set when supplied. Never inherit them across endpoints.

### 4. Install a stable runtime with minimal privilege

Ship one npm package from `apps/daemon` containing the CLI and bundled runtime. A separate supervisor and release store would introduce a second update lifecycle. Stage the runtime under `~/.agent-gateway/bin/` and use absolute paths to Node and the installed entry point. Resolve the real invoking UID, home and account from the OS. Set a predictable working directory, HOME and PATH. Never depend on a shell profile.

Before enrollment, serialize setup for that account, check platform, endpoint, flags, local binding, writable private storage, runtime and service manager. Check elevation with the OS before spending the token. Reject direct root setup. Run npm, networking, config writes and the daemon as the installing user. Use elevation only for narrowly scoped service operations with fixed destinations, validated account data and correctly escaped service definitions. Keep credentials out of privileged arguments, environment and service files.

| Platform | System service                                                                                          | Startup and recovery                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| macOS    | Root-owned `/Library/LaunchDaemons/com.agent-gateway.daemon.<uid>.plist`, `UserName` set to the account | Bootstrap in the system domain, run at load and use `KeepAlive`. Boot out for an explicit stop.  |
| Linux    | Root-owned `/etc/systemd/system/agent-gateway-daemon@<uid>.service`, `User=` set to the account         | Reload systemd, enable for `multi-user.target` and start. Use `Restart=on-failure` with a delay. |

System services survive logout and start without a user login. The UID distinguishes users in the global service namespace. Use a single exclusive runtime lock per account shared by foreground and supervised execution. A private local status socket reports the live process, ID, connection state and last safe error. Check the manager separately to distinguish stopped from disconnected. Avoid treating a stale PID or an old connection as proof of readiness.

References include [Apple's service lifecycle](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html), [systemd user identity](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#User/Group%20Identity) and [restart policy](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#Restart=).

### 5. Persist before starting and make recovery explicit

Use an owner-only directory (`0700`). After enrollment, atomically replace `~/.agent-gateway/config.json` via a private temporary file (`0600`) containing the daemon ID, endpoint, key and headers. Install or refresh the service and wait up to 30 seconds for the newly started process to confirm registration. This deadline bounds the CLI wait only.

| Failure or operation                       | Recovery                                                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Preflight or upgrade rejected              | Correct the prerequisite or header. No token exchange took place.                                                                                                  |
| Exchange response lost or key write failed | Request a fresh command for the same record. Automatic replay could reuse a consumed token.                                                                        |
| Saved key, incomplete installation         | Run `setup` with no token to repair the service from disk. A healthy installation needs no restart.                                                                |
| Registration deadline elapsed              | Report local state, point to `status` and `logs`, and leave transient recovery running.                                                                            |
| Key replaced on the same host              | Verify the expected ID before redemption, persist the new key and restart the service.                                                                             |
| Local uninstall                            | Stop and remove the service and installed runtime. Retain private configuration and logs for recovery, report their paths and explain separate gateway revocation. |

## Risks / Trade-offs

- **Command history and process visibility** → The setup token expires quickly. Operator-supplied headers may contain long-lived secrets. Document exposure in shell history and process listings and use placeholders in examples.
- **Boot environment differs from an SSH login** → Check Node and the home directory at installation. Document that files must be available at boot and that [macOS data protection keychains](https://developer.apple.com/documentation/technotes/tn3137-on-mac-keychains) require a user login context. Online status measures connectivity only.
- **Service installation can fail after rotation** → Preflight first and retain the saved replacement key for repair. Never reactivate an invalidated key.
- **One gateway process owns availability** → Rebuild status from new registrations after restart. Distributed coordination is outside this release.

## Migration Plan

There are no existing daemon records or services to migrate. Deploy the gateway with its store and public WSS endpoint first. Exercise the packaged CLI against a test gateway on both platforms before making setup commands available to operators. For rollback, stop new enrollment, revoke affected credentials, uninstall the host services and preserve the gateway database so identities and revocations survive redeployment.
