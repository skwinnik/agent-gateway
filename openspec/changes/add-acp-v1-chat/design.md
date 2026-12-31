# Design

## Context

See [the proposal](proposal.md) for the operator workflow. Three existing boundaries shape the design.

- `History.send` commits a complete demo pair in one SQLite transaction. The published v1 response requires `simulated: true` on the second message. The dashboard currently reveals this saved text on a timer.
- `Remote` correlates one runtime reply per request and drops pending calls when its WebSocket closes. An ACP turn can take longer than that deadline and require a decision from the client while it runs.
- The daemon's `runtimes/check.ts` deliberately reads one reply and reaps the child. `system/acp-connection` covers that diagnostic. The [planned execution flow](../../../docs/architecture.md#planned-session-execution) needs a long-lived client with a separate lifecycle.

## Goals / Non-Goals

- Keep the gateway authoritative for durable history, ordering and access. Keep the daemon authoritative for running processes and the agent authoritative for its internal context.
- Make the Web workflow recoverable independently of the browser that submitted the turn. Give operators an explicit outcome even when execution cannot be confirmed.
- Support the stable [ACP v1 client contract](https://agentclientprotocol.com/protocol/v1/overview) for text chat with host-configured credentials. Limit optional methods to advertised session operations. Leave optional client filesystem, terminal, elicitation, subagent and compaction interfaces unadvertised.
- Exclude automatic history reconstruction, background prompt retries, provider sign-in and changes to runtime onboarding.

## Decisions

### 1. Separate turn admission from delivery

Use the [turn API](specs/system/turn-api/spec.md) alongside the existing conversation API. Replacing the result of `POST /messages` would break strict clients and cause calls documented as local simulations to execute remotely. Keeping an HTTP request open through an entire turn would also tie its outcome to the sending browser.

```text
Web client          Gateway + SQLite         Daemon             ACP program
    | POST /turns          |                    |                     |
    |--------------------->| commit user + turn |                     |
    |<------ 202 ----------|                    |                     |
    |                      |---- start -------->|-- initialize ------>|
    |                      |                    |-- new/resume/load ->|
    |                      |<--- session bound -|                     |
    |                      |---- commit ACK --->|-- prompt ---------->|
    |<------ SSE ----------|<--- progress ------|<-- update ----------|
    |<------ SSE ----------|<--- decision needed|<-- request ---------|
    |------ choice ------->|---- decision ----->|-- response -------->|
    |<------ SSE ----------|<--- final ---------|<-- prompt result ---|
```

Open the chat stream when the thread mounts. The diagram shows the first send on a new connection. Later turns on the same connection skip initialization and setup. New chat creation remains a local operation. Use a short admission transaction with the existing Web eligibility predicate, current registration check and a unique request key. Check for an identical request first so a client can recover the original acknowledgement. Recheck the registration and environment before dispatch. Never hold a SQLite transaction open across network I/O.

Use strict Zod routes in the management server, typed client and OpenAPI reference. Reuse the text limit of 16,384 characters and 64 KiB JSON body ceiling. A client supplies no routing data, ACP ID or launch settings. A stale browser cannot bypass a lock. After a lost HTTP response, look for the original request ID in the turn list without resubmitting.

### 2. Store separate session, turn and message identities

Add STRICT tables and indexes through `Store`. Extend the transactional history layer instead of storing an execution transcript in the browser or a second database. Keep the existing message shape for every conversation reader.

| Record                | Durable information                                                                                                                                                                                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent session         | Gateway ID, conversation and snapshot revision, daemon identity, opaque host binding identifier, ACP session ID, current or retired status and timestamps. Enforce at most one current record per conversation.                                                                                 |
| Turn                  | Conversation, request and turn IDs, user message ID, nullable session reference, phase, daemon instance and generation, last committed event sequence, deadlines, fresh-context marker, outcome and timestamps. Unique by conversation and request, with one outstanding turn per conversation. |
| Turn messages         | Link the user and each ordered assistant message to the turn by stable gateway message ID. Keep ACP message identifiers local to their session. A demo pair has no turn link.                                                                                                                   |
| Tools and permissions | Scoped tool ID, display order, safe description and status, pending request ID, reviewed options, expiry and resolution. A decision is bound to the exact pending request.                                                                                                                      |
| Conversation cursor   | Monotonically increasing revision for committed changes visible on the conversation stream.                                                                                                                                                                                                     |

Insert assistant text at the first visible chunk and append subsequent chunks to that same message. Coalesce adjacent text in small bounded batches, flushing before tools, decisions and final results. Update the preview and activity from committed history. Keep per-turn message links even if a legacy client appends a demo pair concurrently. Use the existing per-conversation sequence for first appearance. A user message saved before a setup failure carries its unsent status through the associated turn.

```text
accepted --> preparing --> running --------------------> stopped
                 |            |   ^                         ^
                 v            v   |                         |
          awaiting_context  awaiting_permission             |
                 |                                          |
                 +-- confirm --> preparing     cancelling --+
```

A stopped turn records the ACP stop reason. Use separate terminal states for `failed` (known error), `cancelled_before_send` and `outcome_unknown`. A turn can have several pending permissions. Track connectivity separately so a reconnect cannot erase the prior phase. Compare the expected state in each update. The first terminal result wins.

### 3. Manage one live process per active conversation

Use the installed `@agentclientprotocol/sdk` stable v1 entry point, `ClientApp`, `ndJsonStream` and typed request and notification handlers. A pool sharing one process across workspaces would couple their crashes and complicate isolation. Reuse process launch, private runtime resolution, environment construction and process-group cleanup from the check path while keeping the diagnostic's single-write limit intact.

For [session setup](https://agentclientprotocol.com/protocol/v1/session-setup), validate the host directory, use it for the child and ACP `cwd`, and send an empty MCP list. Re-read the launch definition before reuse. Keep a random binding identifier in private host storage alongside the fingerprint of the selected runtime definition. Reuse it across process restarts and unrelated edits. Rotate it when the definition changes. Missing binding evidence prevents reuse of the saved ACP ID. Only the opaque identifier crosses WSS. Keep account login, secrets and fingerprints on the host.

Use the saved ID with the freshly advertised recovery capabilities in [the session contract](specs/system/acp-sessions/spec.md). Keep a load phase until its response so replay never appends to gateway history or authorizes tools. Distinguish an [unknown session](https://agentclientprotocol.com/protocol/v1/error) from missing files, authentication failure, timeouts and transport loss. A transient setup error ends this attempt safely and preserves the saved ID.

On definitive loss before prompting, persist `awaiting_context` and the pending user message. Release the failed connection. Revalidate the binding before accepting confirmation. On successful `session/new`, retire the old session, store the new one and mark the boundary at the pending message in one commit. Acknowledge this binding before the daemon sends the prompt. Cancellation or expiry leaves the context loss unresolved for a future send. A fresh session receives no transcript, summary or previous grants. The agent handles compaction internally.

### 4. Recover events independently of commands

Implement the [sessions extension](specs/system/daemon-connection/spec.md) in `packages/protocol`. Keep the old authentication and registration frames unchanged. After acknowledgement exchange a daemon instance ID generated once per daemon process. Associate it with the authenticated daemon and the gateway's credential generation. Route `runtimes.*` through the existing request map and execution through a separate dispatcher. Do not pipe raw ACP to the browser or overload the runtime request timeout.

Use short JSON-RPC requests for turn start, controls and reconciliation, and notifications for sequenced progress and acknowledgements. Capture the execution owner and a unique turn ID before dispatch. Retain the daemon's turn registry outside the reconnect loop. A repeated start can only observe the same work. Record a dispatch intent before a start can leave the gateway. A crash in that narrow interval can produce a conservative unknown outcome, which avoids running an operation twice.

For each turn, including reuse of a warm process, the daemon reports readiness for the exact session before prompting. In one transaction the gateway verifies the turn is still eligible, persists the binding and records that the prompt may execute. Only that turn's readiness acknowledgement authorizes the daemon to issue the prompt once. If Stop wins before this commit, the turn is unsent. If the commit wins, Stop enters `cancelling` and awaits the actual result. An ordinary progress acknowledgement cannot authorize execution.

- Commit each contiguous batch and its sequence together. Acknowledge after commit. Ignore duplicates, request missing progress on gaps and keep the final event until acknowledged. Fence stale sockets at the gateway.
- During a short outage keep already running work and buffer progress. Pause any work still waiting for a setup acknowledgement. Never grant a pending permission offline. After registration reconcile by owner, turn ID and last committed sequence, including final events. Never recover a turn by repeating its prompt.
- On gateway startup recover outstanding records before permitting another send. Reconcile only the same authenticated owner within the original deadline. A different instance cannot take over an in-flight turn. A later independent turn may restore a saved ACP session on the verified original host.
- A permanent lock invalidates pending decisions in the same transaction. After commit cancel on the original connection when possible. A disconnected daemon must stop on explicit rejection or lease expiry. Accept only final accounting for that original turn until terminal. Never transfer decisions to a new environment.

Initial operational defaults are four live processes per daemon, 15 minutes idle retention, a 90-second setup deadline, a 30-minute turn deadline, five minutes for an operator choice and five seconds for cancellation before forced cleanup. Bound each ACP frame to 1 MiB, use smaller WSS batches within the existing envelope limit and cap unacknowledged progress at 4 MiB per turn for up to 60 seconds disconnected. Evict idle processes first. Reject excess work explicitly. Use bounded queues and testable timers. Stop on overflow and preserve confirmed data.

### 5. Show committed state and scoped decisions

Use a conversation-specific SSE subscription with an initial snapshot of conversation detail and turns, followed by ordered changes. Capture the snapshot and register the subscriber in one synchronous gateway operation. Publish only after commit. Send a new snapshot when access or legacy history changes outside a turn. On gaps or backpressure reconnect to a fresh snapshot. This avoids an unbounded browser replay log. Keep the daemon collection stream isolated.

Feed assistant-ui's external store with stable message IDs and actual execution state. Remove the presentation timer. Key drafts, subscriptions and late callbacks by conversation ID. Show the execution target, old Demo badges, context boundaries, tool status, decision controls and a Stop action as described by [agent chats](specs/domain/agent-chats/spec.md). Preserve accessible controls on mobile and desktop.

Follow [ACP tool permissions](https://agentclientprotocol.com/protocol/v1/tool-calls) and [prompt cancellation](https://agentclientprotocol.com/protocol/v1/prompt-turn). Keep a separate correlation for every JSON-RPC request. Validate the selected option against the exact offered set at both ends. Claim a pending decision atomically before delivery. A lost acknowledgement requires reconciliation of status, never an automatic second approval. Cancel expired requests and resolve outstanding requests on Stop before waiting for the actual prompt result.

## Risks / Trade-offs

- **Management access can execute host software.** Preserve loopback defaults, Host and Origin checks and no-store responses. Document that any management client can act on prompts. ACP permissions do not sandbox the agent. Follow [ACP security guidance](https://agentclientprotocol.com/protocol/v1/security).
- **Agent output can mislead reviewers.** Render safe Markdown without automatic resource loading. Display commands, paths and option scopes as inert text with invisible controls revealed. If review requires unsafe or truncated details, refuse the request. Exclude raw protocol payloads, thoughts, stderr and credentials from persisted progress and diagnostics.
- **Disconnected execution can outlive a revocation briefly.** Bound the disconnected lifetime and terminate on rejection. Surface uncertain outcomes and warn that Stop cannot reverse completed operations.
- **The agent may lack native persistence.** Idle eviction then requires an explicit fresh start. Gateway history stays available regardless of provider support.

## Migration Plan

1. Use the chat deltas from `add-gateway-agents-and-chats` as the baseline for this change. Sync that completed change first when integrating the specs. Its implementation is already present.
2. Stop the gateway, back up `gateway.db` and apply the additive migration on startup. Existing messages keep their IDs and flags. No previous chat receives an invented session or turn.
3. Deploy the gateway and dashboard together. Upgrade daemons independently. Older peers keep their original capabilities. Confirm an old chat shows its Demo history and a supported host can complete two live turns.
4. For rollback, stop new submissions, drain or explicitly cancel active work and stop the upgraded processes. Retain a database backup including execution state. Older binaries ignore the added tables and only simulate sends. Reconcile outstanding turns and any binding edits before resuming execution after an upgrade.
