# Design

## Context

The [proposal](proposal.md) introduces the first channel described in [the architecture](../../../docs/architecture.md#planned-channels-and-routes). The gateway already owns the private directory, process lock, SQLite history, durable queue and daemon registrations. In `apps/gateway/src/history.ts`, `writable` combines Web origin with environment validity. The same check currently gates queue advancement, prompt authorization and decisions in `turns.ts`. The dashboard hides the entire review area when `canSend` is false.

The daemon owns the ACP connection and a single outstanding prompt per conversation. Its live `initialize` currently returns only `agentCapabilities`. The steering advertisement sits outside that object. The WSS peers parse strict schemas and negotiate the session extension before registration. The strict HTTP v1 schemas also reject extra fields.

## Goals / Non-Goals

- Keep Telegram identity, policy, polling and replies on the gateway. Preserve daemon ownership of ACP execution and the original agent environment.
- Distinguish accepting a request, updating a running turn and deciding whether it may proceed. Make every accepted message and decision traceable across restarts.
- Keep a single execution path for Web and Telegram with separate entry checks. Leave Web steering, ACP v2, automatic BotFather changes, provider login, file transfers and a general-purpose channel framework outside this change.

## Decisions

### 1. Keep configuration and credentials per connection

Use the [management contract](specs/system/telegram-management-api/spec.md) in `resources.ts`, `management.ts`, `client.ts` and `openapi.ts`. Give each connection a UUID distinct from its verified Telegram bot ID. Validate the token with [getMe](https://core.telegram.org/bots/api#getme) over HTTPS. Pin the API origin, reject redirects and suppress request URLs, bodies and raw client errors in diagnostics. Capture whether the bot can join groups, its active usernames, privacy setting and private topic support. Refresh on enable, token change and reconnect. Check the bot's own group membership where possible.

Keep a revisioned, strictly validated configuration per bot in SQLite. Store tokens as authenticated ciphertext using the platform's standard authenticated encryption with fresh nonces and a separate randomly generated owner-only key under the gateway directory. Bind the credential to the bot identity and revision of the secret. An irreversible enrollment-style digest cannot authenticate outbound calls. Protect the key from symlink substitution and unsafe ownership or permissions. Missing keys on an existing installation must leave affected bots disabled with a recovery diagnostic, while Web stays usable. Permit verified same-identity token replacement.

Validate credentials outside SQLite transactions. Recheck revision, identity uniqueness, agent references and configuration together on commit. Increment the configuration revision and invalidate obsolete work atomically. Use a separate credential generation to fence pollers. Switching an account in place could deliver another bot's history, so a different identity needs a separate connection. Remove usable credentials and retain historical attribution on deletion.

#### Readiness and discovery

Offer **Check readiness** before and after activation. Show current findings per bot and group with a timestamp and an actionable remedy. Use identity and webhook reads, the bot's own membership, chat reaction settings and the latest observed live session capabilities. Flag limited visibility under [privacy mode](https://core.telegram.org/bots/features#privacy-mode), including the risk of missing an author's reply to their own message. [Membership checks for other users](https://core.telegram.org/bots/api#getchatmember) are only guaranteed for administrators. Mark missing evidence unknown, and keep Chats available if private review cannot verify access. Discard stale findings on revision or credential changes. A check must never start a poller, send prompts or edit Telegram settings.

Keep manual ID entry. For **Detect from Telegram**, create a short-lived, high-entropy challenge under the selected bot and configuration revision. Display the command once, store a digest, and bind the first valid match to the challenge kind. Use the actual sender in private for users and the receiving group or exact forum topic for locations. Use `/connect@bot CODE` in groups so delivery can work in privacy mode. Never trust IDs in user text. Display canonical IDs alongside any names. Confirm via a revision-checked PATCH with the challenge ID and intended rule. Invalidate related challenges on expiry, cancellation, credential change or conflicting edit. Rate-limit attempts.

Recognize reserved setup commands before normal admission, including in an unlisted chat. If the bot is disabled, an operator opening discovery can run a temporary setup-only reader with the same exclusive polling and conflict checks. It must stop when no challenge remains, skip ordinary disabled traffic and never turn on agent access. An enabled bot uses its existing reader. A matching message can supply only a candidate, even if a code is visible to others. Never forward a setup command to an agent, including malformed, expired or reused codes.

### 2. Make inheritance visible and deterministic

Extend the shared sidebar, mobile drawer and hash navigation with `/#/gateways/telegram` and a bot detail route. Use an Add bot dialog for the write-only token and default agent. Show the verified identity, connection health and a separate Replace token action. Keep the bot disabled until the operator reviews access. The editor accepts numeric IDs and detected candidates for users, chats and topics. Show inherited values and their origin next to overrides, including an explicit reset to inherit.

| Scope         | Values supplied here                                                                           | Initial choice                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Bot           | Default agent, busy mode, group steering audience and triggers, decision audience              | Steer, request author, mention or original reply, everyone with access                                      |
| Private chats | Enabled, allowed user IDs, optional busy mode and decision audience                            | Disabled, empty list, inherit mode and reviewers. Private Steer accepts any admitted follow-up              |
| Allowed chat  | Group ID, topic scope, audience, response condition, optional agent, busy and review overrides | No entries. New rules start with selected users, mentions and replies and an explicit choice of topic scope |
| Topic         | Topic ID or General, optional audience, response, agent, busy and review overrides             | Inherit the chat values until explicitly changed                                                            |

Use tagged choices for everyone versus selected IDs, all topics versus selected topics, and any accepted input versus one or more triggers. Omitted override means inherit. An explicit selected list replaces the parent set, including when empty. Group selection and topic membership are mandatory gates. A topic override can deliberately widen or narrow the audience only inside that scope. Show the resulting audience before save, especially when everyone can approve tool use. Duplicate scopes and ambiguous options fail validation. A flat pair of global lists could not express different reviewers or agents per topic.

Resolve the [domain policy](specs/domain/telegram-gateway/spec.md) once per incoming message and re-evaluate it against the current revision before committing or dispatching delayed work. The order matters.

```text
bot enabled + supported update
  +-- private --> enabled + allowed user
  +-- group   --> allowed chat --> allowed topic --> effective audience
          |
          v
  local command? --> authorize and handle locally
          |
  ordinary address or eligible original reply? -- no --> ignore
          |
  resolved route + active environment
          |
          +-- idle, no waiting input --> normal turn
          +-- active and eligible    --> steer this exact turn
          +-- otherwise             --> queue under existing pause rules
```

For agent text, evaluate identity and location first. Then test ordinary addressing. In Mentions and replies, a direct reply to the current initiating message also qualifies if the sender can steer and the effective Steer policy explicitly enables that trigger. Match the exact active turn in the same bot, chat and topic. With the defaults, Anna can correct her own request without a mention. Boris's unaddressed reply stays out of the conversation. Under All messages it queues. A reply to the bot counts as addressed but queues under the default triggers. Any accepted message only changes handling after admission. Hide steering controls under Queue.

Keep the reason for admission and the original turn reference on an eligible correction. Revalidate before initial acceptance. Once admitted, a known unsupported or definitely unconsumed correction can queue even if the original turn finishes. Recheck the sender, current rules and route on promotion without treating a new turn as the old reply target. A new reply arriving after completion has no exception. See the [outcome matrix](specs/domain/telegram-gateway/spec.md#scenario-compare-the-two-response-modes).

### 3. Poll and persist at the gateway

Start one cancellable [getUpdates](https://core.telegram.org/bots/api#getupdates) loop per enabled connection from `serve.ts` under the existing process lock. Long polling fits a private management listener. A webhook would need a public ingress and a separate trust boundary. Check webhook status without deleting it. Limit subscriptions to new messages and callbacks, explicitly ignore other update types and bound request time, batch size and retries. Surface conflicts and invalid tokens. Respect Telegram retry delays and back off with jitter on transient failures. Stop loops, drain pending commits and fence late network results before closing storage.

Extend the existing SQLite migration with these records and uniqueness rules.

| Record          | Purpose                                                                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bot             | Identity, encrypted credential, generation, revisioned policy, polling position and safe health information                                                 |
| Route           | Current conversation for a connection, chat and normalized topic, plus historical agent and revision bindings                                               |
| Incoming update | Unique connection and update ID, gateway request ID, disposition and origin for accepted input. Ignored updates retain only deduplication and position data |
| Input           | Arrival order, initiating or related turn, sender ID and safe label, Telegram message ID, reply target, address facts and queue or steering state           |
| Decision        | Pending request reference, expiring review and option handles, authorized actor on use, winner and resolution                                               |
| Delivery        | Unique source event and part, intended bot, chat and topic, send status, returned Telegram message ID and safe error                                        |

Normalize [messages](https://core.telegram.org/bots/api#message) by bot account, chat type, chat ID and actual topic. Distinguish the threadless root and [General](https://core.telegram.org/api/forum) from selected numeric topics. Check topic indicators and forum context before trusting `message_thread_id`. Ordinary replies can carry thread metadata. Reject ambiguous identities, `sender_chat`, bot senders, guest and business contexts. Interpret Telegram entity offsets in UTF-16. Use current sender identity for authorization, with no imported quote or forwarded identity. Store canonical decimal Telegram IDs and keep them separate from gateway UUIDs.

Route discovery and protected review payloads to their scoped handlers before ordinary message routing. Process a batch in delivery order. Advance the next polling offset only through durable dispositions. Commit the receipt and input, admission or pending decision claim together, then do network work. Recover undispatched durable input by ID and reconcile possibly dispatched operations through the original owner. Deduplicate before routing, including after policy edits. On first activation and explicit re-enable skip pre-activation traffic using a stored activation boundary. Ordinary restarts resume the saved position. Do not equate every smaller update ID with a duplicate after a long inactive period.

### 4. Separate the right to submit from the right to control work

Factor environment checks out of `History.writable`. Retain the Web-only check at every external text entry point, before duplicate lookup. Derive Telegram source, author and route only inside the adapter. Keep binding checks on every submit, prompt authorization, queue dispatch and decision. Reuse existing transaction, coordinator and session machinery. A fabricated Web conversation would expose a bypass through the management API.

Resolve or create the active route on its first accepted request. Use a unique active mapping and a separate immutable conversation ID, preserving the original snapshot. Include a stable, escaped sender identifier in the agent-facing text for shared chats. Keep the human text and attribution distinct for display. Agent output or text impersonating a sender cannot change the gateway's actor. Edits to names, triggers or tokens preserve context. A different target retires the mapping even if it later changes back. On loss of the route, cancel affected work, revoke outstanding choices, discard obsolete waiting inputs and suppress stale deliveries. Preserve prior history and the first permanent lock reason. A temporarily disabled bot can retain the same valid history on re-enable, with no replay of abandoned work.

The [turn contract](specs/system/turn-api/spec.md) keeps HTTP message submission Web-only. Reuse the management decision and queue control routes for active Telegram conversations. Gate those controls separately in `Transcript` and retain `canSend: false`. Keep Telegram in Chats under Read-only, with an explicit explanation of allowed review actions. Use the separate Telegram detail read keyed by conversation ID for authors, disposition and delivery data. Refresh on open, focus and conversation events. Advance the conversation cursor on Telegram-only changes and publish a fresh snapshot through the existing stream. Ignore stale loads. This preserves existing strict response shapes.

#### Telegram conversation commands

Parse the leading `bot_command` entity against the four reserved commands and any explicit bot suffix. Ignore controls for other bots, forwarded controls and unsupported arguments. Handle a delivered bare command or one targeting this bot after the normal bot, location and sender checks. Keep management-only controls and protected review actions separate. Never translate a command into free-form text for the agent. Eligible participants can use every command, including when another user owns the current request or Telegram approvals are disabled. Recommend qualified commands in groups with multiple bots.

| Command   | Behavior in the current bot, chat and topic                                                                                                                                                                                         |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/status` | Report the active phase, including decision waits or an idle state, and the number waiting. Create no history                                                                                                                       |
| `/queue`  | Show waiting entries in order with position, safe author label, source message reference and pause state. Omit prompt bodies and tool details                                                                                       |
| `/stop`   | Capture the exact active turn with the update receipt. Use the existing cancellation path, report pending versus confirmed stop, and keep remaining work paused. If idle, report that state                                         |
| `/new`    | Check for an idle route and an empty queue, including paused work, in the same transaction that retires the current mapping. Retain the old transcript in Chats. The next accepted request creates a fresh conversation and session |

Use the same per-bot receipt ledger as for text. Bind controls to the observed conversation and turn so retries cannot affect a successor. Leave unrelated routes and other bots untouched. A fresh-context decision continues an existing pending turn. `/new` is an independent operation on an idle conversation.

### 5. Use one prompt with optional steering

The [connection delta](specs/system/daemon-connection/spec.md) adds a preferred registration subprotocol. Offer the three old choices after it and preserve enrollment. Update negotiation, runtime support checks and both dispatchers. Old sessions peers continue to handle normal work. Adding fields to their strict frames could break registration or drop a result.

The new peer reports live steering support with session readiness. Read top-level `_meta.steering.supported` and adapter identity from the actual initialize result. The [Codex adapter](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/steering.md) and [Claude adapter example](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/examples/steering.ts) describe the extension. An advertisement alone does not establish support for host-owned fallback. Enable injection only for verified adapter versions supporting `idleBehavior: "promptRequired"` or an explicit compatible capability. Keep evidence and fixture coverage for the supported versions. Unknown or absent support uses Queue with a visible warning. Never probe support by sending a real user request.

Capture the active turn's originating Telegram user and message ID at admission, including queue promotion. Serialize steering attempts per running turn. A qualifying correction can reach its own active turn even with other users waiting. A preparing, disconnected, stopping or decision-blocked turn takes queued input only. Give a pending steering attempt a durable arrival position and input ID. Keep later queue promotion behind unresolved earlier attempts. Recheck ownership and authority before dispatch. Send `sessions.steer` bound to the exact owner and session. The daemon issues [one extension request](specs/system/acp-sessions/spec.md) through the current prompt listener.

| Evidence                                           | Disposition                                                                                                                                                    |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Confirmed injection                                | Append one attributed user message to the turn, flush prior output and start a new assistant segment on subsequent text. Keep the initiating message and owner |
| Unsupported, definitely unsent or `promptRequired` | Restore the input to its arrival position and run normal admission once eligible                                                                               |
| Unknown consumption or unexpected autonomous turn  | Preserve an uncertain entry, pause affected dispatch and reconcile or retire unsafe execution. Never enqueue a second copy                                     |

Use the same bounded sequenced progress and acknowledgements for input outcomes. Serialize finalization with in-flight steering results, bounded by the turn deadline. Transport acceptance alone proves no injection. Distinguish delivery ID from RPC correlation ID. Reconcile results after interruption without resending the correction. A second simultaneous `session/prompt` or cancel-and-resubmit would change turn ownership and could repeat side effects.

### 6. Share a decision without exposing tool details to the group

Use one pending decision record for Telegram and management. Evaluate **Who can approve in Telegram** against current conversation access at review time and again at claim time. The setting controls only Telegram. Show the explanation in [the approval scenarios](specs/domain/telegram-gateway/spec.md#scenario-explain-the-scope-of-the-setting) below the selector.

| Dashboard option               | `whoCanApprove` | Eligible Telegram reviewers                             |
| ------------------------------ | --------------- | ------------------------------------------------------- |
| Everyone with access (default) | `everyone`      | All users with access to this conversation              |
| Request author only            | `author`        | The initiating sender if still eligible                 |
| Selected users                 | `selected`      | Listed users who still have access                      |
| Nobody                         | `nobody`        | No Telegram reviewers, even when the parent allows them |

Use one check for fresh context and all offered permission options, including persistent allowance and refusal. Display the scope of each choice. Steering grants no approval rights. Only an explicit selection can resolve a decision. Address and steering filters apply only to text.

The [operator](../../../docs/architecture.md#gateway-management) can act through Chats or the management API under the existing management access rules. The gateway has no individual operator login. Record `management` for either management path and `telegram` with the acting user's numeric ID for a Telegram decision. The first valid selection wins in a transaction before one delivery to the original owner. Reuse current option, expiry, context-loss, offline and cancellation rules.

When **Nobody** is effective or the reviewer list is empty, omit Telegram review actions in both private and group chats. Reject outstanding Telegram actions without closing the management decision. Otherwise show the full safe review and scoped buttons in the eligible user's private chat. In a group, post a neutral **Review** button in the originating topic. Validate the actual [callback](https://core.telegram.org/bots/api#callbackquery) actor and source message. Use [answerCallbackQuery](https://core.telegram.org/bots/api#answercallbackquery) with an actor-bound, expiring [bot link](https://core.telegram.org/bots/features#deep-linking) to open the protected review in Telegram. Consume the reserved start payload only for that review. It grants no private chat access, creates no private agent conversation and cannot route text to the agent. Keep ordinary replies and the resolution notice in the source topic.

Use opaque random handles within Telegram's callback and start parameter limits. Bind each to the connection, originating chat and topic, actual review message, turn, decision, actor where applicable, option and expiry. Reject copied, expired, malformed or superseded handles. Validate group membership for private review against current evidence, failing closed when unverifiable. Acknowledge callbacks promptly. Present escaped details without truncation before activating choices. If details cannot be shown safely, leave operator review available. Remove obsolete buttons best effort. Never trust a stale keyboard or parse typed approvals.

### 7. Deliver the committed result independently

Use durable outgoing records for review prompts, resolutions and final answers. Send plain text through [sendMessage](https://core.telegram.org/bots/api#sendmessage) with previews disabled, splitting at safe character boundaries within 4,096 characters. Preserve the exact source topic and reply to the initiating message when available. Keep output order per conversation. The dashboard can continue streaming. Mirroring each token to Telegram would amplify rate limits and complicate recovery.

Persist send intent before calling Telegram, then record the returned message ID. Retry only established non-delivery such as explicit rate limiting. Reconcile or mark an ambiguous send unknown. Never change destination, rerun a prompt or blindly replay a possibly sent part. Recheck the route and original requester's access before each queued send. Surface safe availability, failure, empty and uncertain states separately. Keep raw tool calls, internal thoughts and credentials out of shared messages.

#### Per-message feedback

Track desired feedback by source bot, chat and message ID, using committed input state. Set ✍️ for a durable queue entry, replace it with 👀 when the request starts and use ⚡ only for a confirmed injection on the correction itself. A definite fallback gets the queue or start marker. A transport receipt or uncertain result never earns ⚡. Do not mark denied messages, setup, callbacks or local commands.

Use [setMessageReaction](https://core.telegram.org/bots/api#setmessagereaction) with one [supported emoji](https://core.telegram.org/bots/api#reactiontypeemoji). Serialize updates per target, coalesce stale markers and recheck the latest disposition before a retry. Handle forbidden reactions and missing messages as feedback limitations. Never delay a turn or its answer for a reaction. Keep `/status`, `/queue` and the audit view available.

## Risks / Trade-offs

- **Broad decision rights** → Warn that everyone with access initially includes other group participants and that persistent approvals can affect later requests. Show effective rights, narrower lists and the **Nobody** option.
- **Shared task controls** → Every admitted participant can stop another user's work or start a fresh conversation when idle. Show these rights alongside the audience and explain how a stopped queue resumes from Chats.
- **Shared history and host privileges** → New participants with access can ask about prior context. Group readers can see answers. Recommend trusted groups, restricted runtimes and separate agents for sensitive work.
- **Telegram delivery limits** → Privacy mode, missing membership evidence and Telegram's finite update retention can limit delivery. Show actionable status and operator review. Never promise recovery of updates Telegram no longer retains.
- **Compromised gateway account** → Separate key storage protects a database-only copy. The running process can still use tokens. Protect management access, the directory and backups, and support rotation.

## Migration Plan

1. The repository has completed but unsynced specs. Integrate `add-gateway-agents-and-chats` before `add-acp-v1-chat` and both before this delta. The latter supplies the live negotiation requirement and turn contract. Leave those changes intact during proposal work.
2. Back up the stopped gateway. Apply additive SQLite changes transactionally. Existing Web chats, locks, permissions, sessions and queue order survive. No existing chat acquires a Telegram mapping. Create the private key only when needed.
3. Deploy the dashboard and gateway together. Upgrade daemons independently. Verify Queue against a sessions-only peer and Steer with a compatible peer. Enable one restricted bot and verify private and group routing before widening access.
4. For rollback, disable consumers, resolve or cancel active work and reconcile uncertain deliveries. Preserve the database and key separately. Older servers assume every active turn and queue is Web-owned, so restore the pre-change backup before running one and account for later history separately. Never replay Telegram traffic to rebuild it.
