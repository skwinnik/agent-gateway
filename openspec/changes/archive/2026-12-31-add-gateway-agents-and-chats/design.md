# Design

## Context

See [the proposal](proposal.md) for the operator workflow. One gateway owns `gateway.db`, the management HTTP listener and the live daemon registrations. The dashboard reads daemon snapshots over SSE and requests each runtime list on demand. A daemon can change its own configuration while disconnected. Its list supplies local IDs and a configuration revision, with no deletion log.

[The architecture](../../../docs/architecture.md) distinguishes a durable Conversation from a future AgentSession. Current ACP checks end at initialization. The existing React dashboard has a Daemons table, runtime management, Radix dialogs, a mobile drawer and no chat framework.

## Goals / Non-Goals

- Keep a chat auditable independently of the current agent, daemon connection or lifetime of a browser tab.
- Make irreversible transitions safe across clients, including direct API calls during an edit.
- Keep the demo within `apps/gateway`. Leave host filesystem access, agent instructions, tool grants, external adapters, execution state and wire protocol changes for later work.

## Decisions

### 1. Store three related records in the gateway database

Use additive STRICT tables through the existing `Store` connection. A separate browser store would make history depend on the device. Joining every display field to live records would lose the original environment when a host is removed.

| Record       | Data and ownership                                                                                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent        | Stable ID, current name, daemon ID, runtime ID, absolute workspace, environment revision starting at 1, creation and update times, nullable unavailability reason and `deletedAt`.                                |
| Conversation | Stable ID, agent ID, source, optional title, creation and last activity times, `archivedAt`, first `readOnlyReason` and immutable snapshot of daemon ID and name, runtime ID, workspace and environment revision. |
| Message      | Stable ID, conversation ID, per-conversation sequence, role, text, simulation marker and creation time. Enforce unique sequence within each conversation.                                                         |

Retain deleted agents as tombstones so a chat can resolve its agent's last name. Exclude them from agent operations. Keep the agent's daemon ID as a historical reference that survives removal of the daemon row. Enforce conversation-to-agent and message-to-conversation references. Index bindings by daemon and runtime, conversations by agent and archive/activity, and messages by conversation and sequence. Use UTC timestamps over HTTP. Derive counts from the stored chats, including archived ones.

### 2. Make permissions depend on committed history

Use a single synchronous SQLite transaction for each lifecycle change. Re-read the current record in that transaction. Apply the first lock reason only to chats whose reason is still null, including archived chats. A later rebind, second deletion or return to an earlier path cannot clear or overwrite it.

| Event                                                    | Agent effect                                                         | Effect on previously active chats     |
| -------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------- |
| Rename only                                              | Resolve the new name through the agent ID                            | None                                  |
| Change any part of the environment                       | Validate, then increment the revision once                           | `environment_changed`                 |
| Delete agent                                             | Set `deletedAt`                                                      | `agent_deleted`                       |
| Delete daemon or observe runtime loss                    | Mark affected live agents unavailable                                | `daemon_deleted` or `runtime_deleted` |
| Explicitly save a valid binding for an unavailable agent | Clear unavailability and increment the revision, even for reused IDs | Earlier locks remain in force         |

Revisions distinguish successive environments even if their values eventually match. A stored reason explains each lock after the original records disappear. Extend `Store.delete` so credential removal, agent invalidation and chat locks commit together. Preserve socket shutdown and the single daemon snapshot after commit. Credential rotation and revocation keep their existing behavior.

Create each conversation and capture the environment in the same transaction. Compute `canSend` from Web origin, no lock, a live agent record with an available binding, and matching revisions. Recheck under the write transaction on every send. Archive state and transport connectivity are independent. In Demo mode a temporarily disconnected host does not prevent a chat with an already bound agent.

### 3. Observe runtime loss at the management boundary

Share the existing `runtimes.list` call between the runtime routes and binding validation. Match by daemon ID plus runtime ID. Reuse the configured list regardless of last check status. Validate the workspace as an absolute POSIX path and store it as entered. A gateway filesystem lookup would inspect the wrong machine.

- For creation, a changed binding or explicit repair, require a fresh list from the selected registration. Run remote work outside database transactions. A name-only edit skips it. Recheck the target agent and daemon before saving, rejecting stale edits for review.
- Reconcile only a validated complete list or a confirmed removal. For a list, capture the candidate binding IDs and revisions at dispatch, then invalidate only unchanged bindings still missing when the result commits. Discard superseded observations and replies from obsolete registrations. A slow response must never invalidate a newer binding.
- For a confirmed removal, update all affected agents and chats in one local transaction before HTTP success. Serialize conflicting binding changes and removal for that daemon. A remote action cannot be rolled back by SQLite. On local failure return a storage error, refresh from the next successful list and never replay the remote write.

An explicit save of the complete environment distinguishes repair from a rename. A same-ID runtime replacement, a config revision change or a failed check alone provides no evidence of deletion. If a local ID disappears and returns between observations the gateway cannot detect that gap. This keeps the daemon protocol compatible and avoids polling or a new host-side journal.

### 4. Use the existing management contract and a replaceable demo responder

Define shared Zod route schemas for [agents](specs/system/gateway-agent-api/spec.md) and [conversations](specs/system/conversation-api/spec.md). Register them in `management.ts`, `client.ts` and `openapi.ts` with their own request bodies, status codes, errors and examples. Pass the gateway store and existing remote capability through `serve.ts`. Preserve Host and Origin checks, no-store responses, typed errors and the daemon-only SSE payload. Remove the obsolete assertion in `management.spec.ts` that bans agent terms throughout the OpenAPI document. The existing retired-route tests already cover the old daemon paths.

Reuse the 1–128 character name rule for names and manual titles. Reject control characters in workspace paths. Use a bounded JSON body for messages, allowing multiline text. Render an untitled conversation as **New chat**. Set its title once from a short single-line excerpt of the first user message unless already named. Use the most recent message time or creation time for ordering, with ID as the tie breaker. Metadata edits preserve activity.

A local responder returns deterministic demo text. Store the complete user and assistant pair together and return both as JSON. Reveal the saved reply progressively in the selected thread. This gives immediate recovery on reload and keeps a fake transport out of the public protocol. A failed request never triggers automatic resubmission. Refresh history after an uncertain result and show an actionable error. A future live responder will require its own turn and delivery contract.

### 5. Integrate the dashboard without making chat the home screen

Use hash navigation for `/#/agents`, `/#/chats` and `/#/chats/{conversationId}`, with list filters in the fragment. This keeps `/` as Daemons and supports reloads through the current asset allowlist without a catch-all HTML route. Leave `/docs` unchanged.

- Extend the existing global sidebar and mobile drawer. Reuse the table style, search and status controls for Agents. Use dialogs like Add daemon for agent creation, editing and chat selection, plus a destructive confirmation for deletion. Only request runtimes for the chosen daemon. Reset the old selection on host changes. Show a live count of affected chats for an environment edit. Send only the name on a rename.
- Keep Chats as a separate split view with a searchable, filterable list and a thread. Preserve list state when opening a chat or returning on mobile. Show Rename and Archive or Unarchive on each row and in the thread menu. Use the right-side Sheet for details. Keep source visible without a source picker. Show loading, empty, unavailable and retry states independently of the daemon stream.
- Use `@assistant-ui/react` thread, message and composer primitives with `useExternalStoreRuntime` backed by gateway records. This keeps one source of history and fits the existing Tailwind and Radix styles. Render Markdown and highlighted code with raw HTML disabled. Show Demo, timestamps and agent identity. Keep editing, regeneration, attachments and provider controls out of the thread.
- Key the view, draft and progressive display by conversation ID. Ignore stale loads and cancel presentation timers on navigation. Reload on entry, focus and relevant writes. On a send conflict refetch the selected conversation and show its reason. A disabled composer alone cannot enforce the server rules.

## Risks / Trade-offs

- **Management access exposes transcripts and paths.** Keep access private, document backup sensitivity and exclude request content from logs, errors and daemon events. Snapshots contain no command, arguments, environment variables or credentials.
- **The host and gateway can disagree until a successful list.** Distinguish an unavailable runtime from a failed read. Surface errors and permit a manual refresh. Never infer loss from an empty UI during loading.
- **The audit history grows over time.** Fetch summaries separately from the selected history. Keep archival reversible and exclude deletion and automatic retention policies from this release.
- **A browser can outlive a binding.** Verify permissions on commit and test both orderings of a racing send and lifecycle change.

## Migration Plan

1. Back up the private gateway database with the server stopped. Add the new tables and indexes transactionally on startup. An existing gateway starts with no agents or chats and preserves daemon IDs, credentials and registration history.
2. Ship the dashboard, server, published API and operator guidance together. Verify existing hosts still list runtimes, then create a test agent and reopen an archived chat after restart.
3. For rollback, stop the new gateway and retain a backup of its database. The prior build can use the original daemon table and ignores the new tables. Avoid binding changes with the prior build because it cannot record their effects. Reconcile missing hosts and runtime IDs before resuming the new workflow. Restoring a pre-upgrade backup discards subsequent history.
