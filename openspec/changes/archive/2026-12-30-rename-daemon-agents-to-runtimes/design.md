# Design

## Context

The stable tag `v0.1.0` predates the management dashboard and daemon launch profiles. The current canary contract spans the CLI, an account's private files and socket, the WSS extension, the HTTP API and the dashboard. The gateway forwards operations to a connected daemon and stores no launch definitions. The logical Bot appears in the target architecture and in references to bindings. There are no gateway Bot records to migrate.

## Goals / Non-Goals

**Goals**

- Give the same configured launch the same name and ID across every interface.
- Keep host configuration, ACP identity and the gateway's future assistant identity independent.
- Preserve safe operations during a rolling upgrade and make a canary rollback possible.

**Non-Goals**

- No new execution backend, runtime type field, process pool, session lifecycle or permission model.
- No changes to the product name, package names, home directory, daemon enrollment, service manager identifiers or third-party contracts.

## Decisions

### Name each concept by its owner

| Owner             | Concept              | Meaning                                                                                                           |
| ----------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Gateway           | Agent                | Logical assistant selected by a route. It has instructions, tool grants, a workspace and one runtime reference.   |
| Daemon account    | Runtime              | Reusable launch definition keyed by a local `runtimeId`. A gateway reference is the pair `(daemonId, runtimeId)`. |
| Messaging service | Telegram bot account | Credentials for a Channel. One channel may route messages to several agents.                                      |
| ACP               | ACP agent            | The program at the other end of the ACP connection. Its reported name and version describe the program.           |

For example, Developer and Reviewer may select `codex-work` on the same daemon by its UUID, each with a different workspace and tool grants. A second runtime `codex-home` may launch the same executable with a different environment. A check starts a temporary process and stops after initialization. Listing the runtimes starts nothing.

In `docs/architecture.md`, use Agent in the route table, conversation lookup, authorization, tool grants and examples. Describe the session binding separately from the launch definition and label the host-side program in diagrams as an ACP program. Keep `agentInfo`, `agentCapabilities`, ACP SDK methods, Registry metadata, adapter package names and user-supplied values verbatim. A global text replacement would change protocol fields and executable paths.

### Replace the canary contract together

| Surface                                    | Canary                                            | Replacement                                             |
| ------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------- |
| CLI and dashboard                          | `agents`, Agents, Agent ID                        | `runtimes`, Runtimes, Runtime ID                        |
| HTTP below `/api/v1/daemons/{daemonId}`    | `/agents`, `/agent-candidates`, `/agent-registry` | `/runtimes`, `/runtime-candidates`, `/runtime-registry` |
| Saved entries, path parameters and results | `agents`, `agentId`, `agent_not_found`            | `runtimes`, `runtimeId`, `runtime_not_found`            |
| Management RPC and WSS extension           | `agents.*`, `agent-gateway.v1.agents`             | `runtimes.*`, `agent-gateway.v1.runtimes`               |
| Host configuration and check cache         | `agents.json`, `agent-checks.json`                | `runtimes.json`, `runtime-checks.json`                  |
| Local management and new installs          | `agents.sock`, `agents.lock`, `agents/`           | `runtimes.sock`, `runtimes.lock`, `runtimes/`           |

Keep the existing operation suffixes, revision query, data limits, status codes, correlation rules and cancellation behavior. Keep candidate `id`, `registryId`, `selection`, `source`, `lastCheck` and the launch definition shape. Generate OpenAPI and the dashboard client from the same runtime contract. Supporting aliases would reserve the old agent names for a second meaning. A parallel API version would duplicate a contract that has yet to ship in a stable release. The v1 exception covers only this replacement.

The gateway selects the new extension only when offered. Enrollment uses `agent-gateway.v1`. An old canary and a new peer share only the base protocol, so registration, heartbeats and reconnects continue. Runtime controls report unsupported until both peers upgrade. Never translate or replay a request across protocol generations.

### Keep the daemon process lock separate

The existing `apps/daemon/src/runtime.ts` runs the daemon connection loop. Give the loop and its options explicit daemon names when reorganizing the modules. Reserve the plural `runtimes` namespace for saved launches. Preserve the existing `runtime.lock` path for exclusive daemon ownership across versions. Reusing or moving it for runtime configuration would either deadlock writes or let two daemon versions run concurrently. Keep the staged daemon executable and macOS LaunchAgent intact.

### Move capabilities without rewriting history

Replace the three daemon-specific `agent-*` capability paths with `runtime-*` paths in the same sections. Pair each full removal with the corresponding added requirements. Use the change's capability retirement marker so sync removes the empty predecessors and leaves archived changes intact. Retaining those paths would make future gateway agent work ambiguous. Update shared capabilities in place.

## Risks / Trade-offs

- A canary user who skips the transfer sees an empty runtime list. Put the upgrade steps before the first write example and document how to check the selected account. The new daemon never falls back to the old file.
- A proxy may drop the new subprotocol. Verify the negotiated extension separately from the online indicator and document the new allowlist.
- Saved binary paths may still contain `agents/`. Preserve those paths so shared executables keep working. New downloads go under `runtimes/`.
- An unchanged list may have a different revision after conversion. Clients must read it again before any mutation. A missing or mismatched check entry yields an unchecked runtime.

## Migration Plan

1. Update proxy rules to permit the new extension and base protocol. Upgrade the gateway first. Pause canary automation and stop the old daemon before editing the account's private files or persistent volume.
2. Keep a private backup. If `agents.json` exists, copy its contents to a new owner-only `runtimes.json` and change only the top-level key from `agents` to `runtimes`. Preserve all IDs, commands, arguments, environment entries and source metadata. If the destination exists, review both files and reconcile by ID before proceeding. Never overwrite either file blindly.
3. Optionally copy the private `agent-checks.json` to `runtime-checks.json` when the destination is absent. Preserve the existing fingerprint of ID and definition. Keep the directory at 0700 and files at 0600 under the daemon account. Leave installed binaries, `config.json`, keys and service identity in place. Skip file transfer on hosts without canary state.
4. Upgrade the daemon and CLI, update client paths and payloads, and verify `runtimes list` and the dashboard against the expected IDs and check results. Refresh revisions. Run an explicit check only when execution is intended.
5. For rollback, stop new writers, retain a private copy of new state, and restore the previous pair and matching proxy and client settings. Reuse the untouched old files or reconcile later edits by reversing the top-level key change. Retain any binary directories still referenced.
