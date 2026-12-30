# Design

## Context

See [the proposal](proposal.md) for the operator workflow. Today `apps/daemon/src/runtime.ts` authenticates, registers and monitors pings. The gateway retains each live socket in `endpoint.ts`. Both peers validate strict JSON-RPC envelopes with a 4 KiB limit. `status.sock` sends one status snapshot and accepts no commands. The dashboard reads daemon snapshots and uses the public management contract in `apps/gateway/src/contract.ts`.

The [project architecture](../../../docs/architecture.md) assigns execution to the host. ACP specifies [stdio](https://agentclientprotocol.com/protocol/v1/transports) and [initialization](https://agentclientprotocol.com/protocol/v1/initialization). Local discovery, file editing and routing between gateway and daemon belong to Agent Gateway.

## Goals / Non-Goals

**Goals**

- Run discovery and checks in the environment the operator is configuring. Make the same host operations available before enrollment, during a gateway outage and remotely while connected.
- Keep the daemon useful on an empty host. A scan, a catalog entry, a saved command and a verified connection convey different information.

**Non-goals**

- A permanent agent process, attachment to existing processes, persistent check history, sessions, workspaces, model selection, prompts, MCP or ACP extensions.
- Account management, new management authentication, global software installation, automatic upgrades, uninstalling third-party packages or managing toolchain versions.

## Decisions

### 1. Share one host implementation

```text
Dashboard / external client --> /api/v1 --> gateway --> registered WSS --+
                                                                        |
Local CLI --> private agents.sock when the daemon runs -----------------+--> host operations
          --> in process when stopped ---------------------------------+       |
                                                                   agents.json + ACP child
```

Keep typed operations in `apps/daemon`. Use the same input validation, resolution, checking and persistence from every path. A separate owner-only `agents.sock` keeps existing status readers compatible. Bind it under the runtime lock in both launch modes and close it on shutdown. A live daemon uses its own environment even when the CLI was opened from a different shell. If the socket is unavailable, acquire the runtime lock to confirm no daemon is running before invoking the same operations directly. Report a busy or older daemon if the lock is held. An independent CLI process running checks unconditionally could report a misleading success for a service with a different PATH.

Expose `agents configure`, `agents list`, `agents check [id]` and `agents remove <id>`. Only the wizard needs a TTY. Enable Agents from a daemon row in the dashboard. Show Detected, ACP Registry and Custom choices, then a review with the target host, ID, source, executable or distribution, version where applicable and any missing tools. Clearly label **Add and check** and **Replace and check** as executing software. Never run on selection alone. Implement check-all by iterating the same check-by-ID operation and retaining each outcome.

### 2. Make the account file authoritative

Keep `config.json` dedicated to enrollment. Add `~/.agent-gateway/agents.json` beside it. A custom file can be as small as this example.

```json
{
  "agents": {
    "work": {
      "command": "/opt/tools/my-agent",
      "args": ["acp"],
      "env": { "AGENT_PROFILE": "work" }
    }
  }
}
```

Validate IDs as 1–64 lowercase letters, digits, hyphens or underscores with an alphanumeric first character. Reject duplicate keys, invalid environment names, NUL bytes, missing commands and relative paths containing separators. Allow bare command names in hand-written files. Resolve to absolute paths on wizard saves. Preserve argument boundaries and allow two IDs for one executable. Optional source metadata records the Registry ID, version and distribution for display. A saved definition is runnable from its command, arguments and environment without consulting the catalog.

Reuse the account, private path checks and atomic private writes in `local.ts`. Read the file on each operation. Compute an opaque revision over the current file, with a distinct value for absence. Reject stale or conflicting requests before starting work. After a successful check, serialize writers with a short account lock, re-read and compare the revision, update one entry and atomically rename a mode-0600 file. Never hold the write lock during a network call or process check. Manual edits are detected on re-read. Editors that bypass the lock can still race the final rename.

Keep environment values write-only in the public contract and avoid echoing stored arguments. Replacement supplies a complete new definition. Show that it will replace existing settings before confirmation. Return only safe summaries, keeping the local file available for direct editing. A separate gateway copy would drift after local edits and expose private settings.

### 3. Resolve the three sources on the host

**Detected.** Look up known executable names in absolute PATH entries and account-specific locations, including `~/.local/bin`, the daemon's Node directory, `/opt/homebrew/bin` on macOS and the service system path. Exclude relative entries, project-local package bins and temporary npx launch directories. Prefer the first valid executable per recipe and deduplicate matching paths. Include `hermes-acp`, `opencode acp`, `codex-acp` and `claude-agent-acp`. Offer `codex-acp` and `claude-acp` Registry entries as setup hints when only their base CLIs are present. A present executable proves neither ACP support nor an active login.

**Custom.** Resolve the operator's executable using the same rules. Accept arguments as separate values and environment overrides as key/value pairs. Supply an explicit child PATH so scripts using `/usr/bin/env` can find their interpreter. Keep user HOME and the execution environment, including host-provided provider settings. Never inject daemon credentials or proxy headers. Never source interactive shell profiles.

**ACP Registry.** Fetch the [stable index](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json) on demand from the daemon. Validate its [v1 format](https://github.com/agentclientprotocol/registry/blob/main/FORMAT.md) with bounded input and time. Show all entries, including unsupported ones with a reason. Return concise choices and a fingerprint of each normalized launch definition. On confirmation, resolve the selected ID, version and distribution again and compare the fingerprint. Apply the same review check to detected paths. Never accept a client-supplied download URL as a Registry selection.

| Distribution | Resolution on confirmation                                                                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npx`        | Use the absolute runner path with `-y`, the exact npm package including its version, then the entry's arguments. Run from a private working directory outside any project.                                                     |
| `uvx`        | Use the absolute runner with the pinned Python package and its arguments. Normalize `name==version` to the [supported tool invocation](https://docs.astral.sh/uv/guides/tools/) and preserve pinned `name@version` selections. |
| `binary`     | Match Darwin or Linux, CPU and libc to a Registry target. Use that target's archive, relative command, arguments and environment.                                                                                              |

Honor the distribution environment for all three. Prefer the package's explicit pin. For an unversioned package use the entry version. Reject unsupported package syntax and floating versions instead of guessing. Runners own their caches and may need network access again. Saving their pinned invocations avoids maintaining separate npm and Python installations.

Download binary assets over HTTPS into a fresh private directory under `~/.agent-gateway/agents/`. Bound redirects, download size, expanded size, item count and execution time. Check any declared SHA-256 before unpacking. Handle ZIP, tar.gz/tgz, tar.bz2/tbz2 and raw executables. Reject escaping paths, links, special files and commands outside the installation. Preserve nested program layouts and verify the target is an executable file. Use a unique directory per installation. Publish its path in the configuration only after the check passes. Clean up uncommitted downloads on failure. Removing an ID leaves executables alone because another profile can reference them.

### 4. Use a single bounded ACP handshake

Use the [official TypeScript SDK](https://github.com/agentclientprotocol/typescript-sdk#choose-a-protocol-entrypoint) through its stable v1 entry point. Bundle runtime dependencies into the daemon entry because `stage.ts` copies only that file. For each check spawn the absolute program without shell interpolation in its own process group. Connect the SDK's newline-delimited stream to the child's stdin and stdout. Drain stderr separately without logging it. Limit bytes before JSON decoding and suppress raw SDK diagnostics.

Send only `initialize` with `protocolVersion: 1`, `clientCapabilities: {}` and `clientInfo` identifying the daemon and its packaged version. Validate the response and project bounded, display-safe name, version and selected capability flags. Never persist or forward the full response, account data or authentication descriptors. A supplied `authMethods` list does not imply a failed connection. Translate ACP `-32000` to `auth_required` in the check result only.

Close stdin after the response. On every exit path wait briefly for graceful exit, then terminate remaining group members and escalate if needed. Abort on cancelled work or shutdown. Give a confirmed acquisition and check a finite overall budget including runner startup. Keep the gateway deadline longer than the host deadline and cleanup grace period. A reusable process pool would introduce session ownership and recovery work beyond this check.

### 5. Extend the registered connection without breaking older peers

Offer `agent-gateway.v1.agents` and the existing `agent-gateway.v1` on runtime connections. Select the extended subprotocol only when offered and supported. Enrollment retains v1. Keep both authentication and registration payloads unchanged. Older peers validate these objects strictly, so adding a capability field there could prevent registration. Document both offers for proxies.

Use separate strict schemas in `packages/protocol` for post-registration JSON-RPC requests (`agents.list`, `agents.discover`, `agents.registry`, `agents.add`, `agents.replace`, `agents.check`, `agents.remove`) and their replies. Install a dispatcher before accepting work to avoid losing a request immediately after acknowledgment. Route by live socket and request ID. Limit outstanding calls per connection. Release timers and callbacks on termination or replacement and ignore stale replies. Keep enrollment rate limits separate from valid responses to gateway requests.

Preserve 4 KiB limits for legacy traffic and pre-registration messages. Allow bounded larger frames on the extended connection for catalog and configuration summaries, with a 1 MiB maximum. Enforce smaller per-operation input limits and return explicit size errors. Never truncate a catalog silently. Avoid embedding launch data in registrations or fleet events.

### 6. Keep the HTTP API usable without the dashboard

Implement [the agent management contract](specs/system/agent-management-api/spec.md) on the existing management listener. Match nested agent paths before the generic daemon detail route. Extend the shared route definitions, typed client, error mapping and OpenAPI generator with per-operation inputs, examples and path parameters. Retain the existing daemon snapshot format.

- Return `{ revision, agents }` from list. Require that collection revision as a `revision` query parameter for add, replace and remove. Expose a tagged selection (`detected`, `registry` or `custom`) and require a new ID only for creation.
- Return a safe `{ agentId, revision, check }` for a successful check or save. Keep only the last completed status and any safe failure code per account, ID and launch definition in the private `agent-checks.json` file. Return matching results as `lastCheck` on list without changing the configuration revision. Refresh on view entry, mutation, reconnect or explicit reload.
- On a lost reply report `outcome_unknown` and offer a fresh read. Reissuing a write could execute third-party code twice. Keep cancellation of connection-bound work separate from local CLI activity.

## Risks / Trade-offs

- **Management access grants code execution** — Keep the loopback default and existing origin checks. Warn operators to protect all management paths behind their proxy. The current HTTP origin comparison needs a compatible upstream Host and Origin after proxy validation. Document and test that deployment without trusting arbitrary forwarded headers.
- **Untrusted software or output** — Show the source and explicit execution action, validate and bound downloaded data, escape terminal and browser display fields, and keep settings and raw output out of telemetry. Running an agent grants the OS permissions of its account. ACP provides no sandbox.
- **Different launch environments** — Report the execution context and missing prerequisites. A successful CLI check before service installation can differ from a later service or container check.

## Migration Plan

1. Deploy the gateway with both runtime subprotocols supported. Existing hosts remain online with remote agent actions unavailable until upgraded.
2. Upgrade the daemon and configure agents explicitly. No agent file, provider credentials or Registry connectivity are needed at startup. Verify a staged service and a volume-backed container.
3. Roll back either side independently using the original subprotocol. Older software ignores the separate agent file and installation directory. Preserve both for a subsequent upgrade.
