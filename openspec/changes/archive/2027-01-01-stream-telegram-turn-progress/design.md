# Design

## Context

See [the proposal](proposal.md) and [the example with two calls](specs/domain/telegram-gateway/spec.md). In `apps/gateway/src`, `Turns.apply` accepts sequenced progress and saves it in a history transaction. `turnMessages` maps chunks to messages. `turnTools` keeps each call's first position and merges later fields by call ID. Chats can already render this order.

`Store` calls `Outbox.capture` before commit. Today it waits for `finishedAt`, selects only assistant rows and joins their text with an empty separator. The outgoing worker sends that result once, splitting only for length. The only edit operation clears review buttons. The existing Unicode delivery test deliberately keeps a private tool title out of Telegram.

## Goals / Non-Goals

**Goals**

- Commit delivery intent with accepted progress and use the existing bot worker for network calls.
- Bound work per update and keep a stable mapping from each visible part to its Telegram message across retries and restarts.
- Keep typing independent of durable delivery and of the agent's progress rate.

**Non-Goals**

Keep the daemon protocol, stored Chats transcript, Web streaming, approval workflow and public API shapes intact. Exclude new bot settings, formatting changes, historical reposts and per-token notifications.

## Decisions

### Capture accepted events while their boundaries are available

Wire a synchronous progress callback from `Turns.apply` through `Store` to the Telegram outbox. Call it for accepted text, tool and confirmed steering events after their history writes, inside the same transaction. Supply the resolved local message identity for text and the merged call for tools. Ignore Web turns. Keep terminal handling in `Outbox.capture` so timeouts and cancellations outside the progress stream are covered. Only committed rows reach the worker.

Reading the final transcript loses timing. Rebuilding the whole turn on every notification also loses a boundary when `Turns.append` accumulates anonymous chunks on both sides of a tool in the same row. The callback preserves those boundaries without changing Chats or consuming the browser event stream.

| Accepted event                         | Effect on Telegram output                                                                                                          |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| First text for a distinct message      | Start a reply in first-seen order. Accumulate whitespace until there is visible text.                                              |
| More text for a known explicit message | Append to that reply using its local identity, including a late chunk.                                                             |
| Text without an ID                     | Combine adjacent chunks. Start a fresh reply after a new call, a distinct reply or a confirmed correction.                         |
| First occurrence of a call ID          | Add a line to the current tool series or start a new series after intervening text or a correction.                                |
| Update to an existing call             | Patch its original line, even after later replies. Keep the current series and reply boundaries intact.                            |
| Confirmed steering                     | End the current series and start a new text segment on the next reply. Keep the original request as the target and omit user text. |

Use the turn ID and first accepted sequence to identify each block. Save the mapping from call ID to block and line within the turn. Render only allowlisted protocol `kind` and `status` labels, for example `Execute · in progress`. Map missing values to `Tool` and `unknown`. Never use the dashboard's title fallback, which can include a command. Keep review prompts on their existing independent path.

### Send once and edit the acknowledged part

Add SQLite records alongside `telegramDelivery` for the turn's block order, source identities and per-part delivery revisions. Keep one delivery row per visible part, in first-send order, with the original request ID. Retain `answer` for assistant text and use `tools` for a series so the existing Chats reply summary still counts only answers. The audit shows the latest delivery state per part. Storing every intermediate version as a separate delivery would grow the audit with each chunk.

1. Store the latest desired text and revision. Split plain text with the current Unicode-safe limit of 4,096 UTF-16 units. Append only to the tail part and start continuations as needed. For tool series, reserve the longest possible label and status per line when assigning parts so late updates never move a line. Skip empty or unchanged submissions.
2. Use [sendMessage](https://core.telegram.org/bots/api#sendmessage) for a new part, preserving the original reply target, topic handling and disabled link previews. Persist the in-flight revision before dispatch. Store the returned message ID on acknowledgement.
3. For a known target, use [editMessageText](https://core.telegram.org/bots/api#editmessagetext) with its chat ID, message ID, new text and disabled previews. Keep send-only parameters out of edits. Match acknowledgements to the attempt and reader generation. If a newer revision arrived in flight, leave it pending. Preserve the target across edits, including rate limits.
4. Send the first visible part promptly. Combine bursts of updates to a part and start with a one-second edit interval per chat. Deliver the latest pending content at a boundary or termination, respecting [Telegram limits](https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this). Keep first sends ordered within the conversation. A local edit timer must allow other conversations and time-sensitive review prompts to proceed.

A private [message draft](https://core.telegram.org/bots/api#sendmessagedraft) is temporary and requires a separate send to persist it. Ordinary bot messages support the same delivery model in groups and private chats.

### Finalize without rebuilding the answer

On normal completion flush outstanding revisions and emit no extra answer. If the turn contained no nonblank assistant text, retain the current empty-result notice, including for a tools-only turn. For cancellation, known failure, uncertainty or a limit, preserve partial output and emit one safe terminal notice using the existing outcome distinctions. Combine applicable empty and limit notices. Deduplicate notices by turn. A queued request gets independent blocks and a new reply target.

### Keep recovery scoped to the affected output

Recheck the route, sender, bot generation, exact destination and original request on sends, edits and retries. Extend route invalidation to clear pending revisions and prevent late acknowledgements from reactivating abandoned work. Derive edit targets only from confirmed deliveries in that scope. Keep explicit 429 delays while replacing obsolete pending content. Record a 401 before handing it to the existing credential coordinator.

Retain the existing failed and unknown outcomes for definite rejections and ambiguous attempts, including interrupted sends and edits. Keep any known message ID. Stop further mutations of that part and suppress its dependent continuations. Scope the existing failure prefix to a block so a broken tool message cannot suppress an independent final answer. Preserve diagnostics in the existing delivery audit, separately from execution. Blind replacement could duplicate a successful send or leave two conflicting answers.

### Derive typing from current work

Run an independent, cancellable task under the active bot reader in `telegram/polling.ts`. Track at most one outstanding action per location and turn. Use current committed state at startup and on refresh. Wake on committed turn changes and successful message sends to that location. In `preparing` or `running`, with valid access and no reconnection pending, request [sendChatAction](https://core.telegram.org/bots/api#sendchataction) with `typing` and the same chat and topic selection as a reply.

Telegram clears the indicator on a new bot message and expires it within five seconds. Renew after a send if still active and every four seconds during quiet work. Coalesce overlapping wakeups. Stop scheduling on a decision wait, reconnection, cancellation, terminal state, access loss or reader shutdown. Resume from fresh eligibility only. Reject stale callbacks by turn and reader identity. A recipient may briefly see the last indicator until it expires.

Keep timers in memory. A durable queue could show typing after the work ended. Handle 429 delays locally and pass confirmed credential rejection to the existing coordinator. Never wait for typing in the reply, reaction or decision workers.

## Risks / Trade-offs

- Partial text can precede a failure → Preserve it and show the actual outcome. Document this in the Telegram guide.
- A slow send can overlap many updates → Keep only the latest desired version and the in-flight revision. Exercise delayed acknowledgements and crashes with a fake transport.
- A tool may omit fields or end without a final status → Display the last known values and never infer success from the turn outcome.
- The old sender treats every pending text operation as a new message → Drain live work before rolling back.

## Migration Plan

1. Create the additional tables and indexes idempotently in the existing startup transaction. Preserve legacy deliveries, message IDs, pending reviews and all completed turns. Do not generate progress from old history.
2. Mark new Telegram turns for live delivery at admission, including queue promotion. Let turns already open at upgrade finish through the existing final-only path. Keep this distinction across restarts. A turn must use one delivery mode throughout.
3. To roll back, stop admitting work, let live turns finish and drain outstanding sends and edits. Verify no live operation is pending or in flight before starting the previous version with the same database and key. Never replay an uncertain send to drain the queue.
