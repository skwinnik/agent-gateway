# Session state and routing

[Architecture overview](../architecture.md) · [Components](components.md) · [Agent protocol](agent-protocol.md) · [Channels](channels.md)

The gateway keeps enough state to route a reply to the correct agent and
recover after a disconnect. The agent remains responsible for what happens
inside a conversation.

## State ownership

| Owner               | Authoritative data                                                                                     | Recovery after restart                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Agent or Agent Host | Key, sessions, history, active turns, requests, outcomes, event outbox                                 | Restore local state and retry unconfirmed events               |
| Gateway             | Registry, access policies, routes, commands, accepted events, jobs, leases, results                    | Resume pending routing and make expired leases available again |
| Channel adapter     | Provider account, topic, message and callback mappings, polling offset, processed updates, job results | Resume recorded work and report saved results                  |

Each component uses [its own persistent storage](components.md#storage-durability).
The gateway and adapter communicate through the [channel API](channels.md#channel-delivery).
A disconnect removes the live tunnel while the registration and saved
work survive. No component needs another component to restart first.

## Destination access

The gateway checks the [administrator's allowlist](components.md#gateway-routing-policy)
for the pair of authenticated channel and top-level destination. In Telegram,
this destination represents a private chat or group. The AHP chat URI
identifies a conversation inside the agent, independent of Telegram.

1. Require an enabled channel and a destination registered to that channel.
   A topic inherits its parent's grants. Record the parent when creating
   the topic mapping and reject attempts to change it.
2. Limit discovery, session history, pending requests, and subscriptions
   to allowed agents. Apply the same check to direct lookups by ID, commands,
   binding changes, and decisions. A known ID grants no access.
3. Keep bindings, subscriptions, command results, and streams scoped to
   their originating destination. Two chats sharing an agent can see the
   same sessions but cannot manage each other's routes.
4. Check current access before dispatch, routing, and delivery claims.
   After revocation, stop streaming the agent's updates to that chat,
   reject further commands and callbacks, and mark unauthorized queued
   jobs obsolete. A late topic report cannot restore access.

## Identity and relationships

```text
Agent ---- Session ---- Chat ---- Turn ---- Messages and tool activity
                         |
                         +---- Pending requests
                         |
                      Binding ---- Destination ---- Channel
                                       |
                      Subscription ----+
                           |
                     Agent and event filter
```

The gateway scopes AHP session URIs to registered agents. The examples
abbreviate `ahp-session:/tests-42` to `tests-42` in the Gateway API.
Thus `(developer, tests-42)` and `(infrastructure, tests-42)` identify
different conversations.

A **binding** has a gateway-issued `bindingId` that permanently identifies
one channel, destination, agent, session, and chat URI. An interactive
destination has at most one active binding. Removing or replacing it
retires its ID permanently, even if the same route is later recreated.
For user-initiated bindings, verify the selected chat against the
session's current default. For agent-initiated conversations, pin the chat
named in the event.

Before dispatch, verify the original binding is active, the channel and
agent are enabled, and current AHP state confirms that chat belongs to
the session. Reject a missing or changed default for a user-selected
default chat. If verification is unavailable, block dispatch. Never
substitute the destination's latest binding or another chat.

The pair `(agentId, eventId)` identifies an event across retries. A Gateway API
request ID identifies one pending question or decision across all bindings.
For a question, map it to the agent, session, chat, and AHP input request ID.
For a tool approval, the gateway persists the mapping from `req-5` to its
agent, session, chat, turn, and tool call, including the action, arguments,
and choices shown to the user.
Save this record before exposing the request. Reuse this ID on redelivery and never
assign it to another decision. The [host's approval rule](agent-protocol.md#tool-approvals)
ensures the same tool call cannot prompt twice.

A **subscription** selects events by agent and event type, including
those from unbound sessions.
The [configuration example](components.md#gateway-routing-policy) routes
attention and permission events from `infrastructure` to `tg-personal`.
A binding can exist without a subscription, and vice versa. AHP channel
subscriptions control which state the gateway observes. They confer no
delivery rights and do not limit which events an agent submits over HTTPS.

## Routing human interactions

For each authorized route, follow the [intent recorded by the host](agent-protocol.md#human-interaction-tools).

- **Notification.** Queue the message directly for the destination, even
  when the event includes a chat URI. Leave existing bindings unchanged.
- **Attention.** Use a matching binding or establish one for the specified
  chat. In Telegram, create a topic if needed and supported. A reply is optional.
- **Question.** Use the same interactive route as an attention request.
  Verify the pending AHP request before accepting an answer. If no route
  matches, the question remains pending and discoverable through
  `request.list` in authorized destinations.

## Routing an incident

The [incident example](agent-protocol.md#an-agent-contacts-a-person) starts
with no Telegram topic for `(infrastructure, incident-7)`.

1. The gateway records the new session. Session discovery alone need not send a notification.
2. The attention event `evt-101` matches the subscription for `tg-personal`. The gateway checks the channel and destination and queues a destination request for `tg-personal` with ID `delivery-101`.
3. The adapter claims the job, creates or reuses the topic, and [reports its reference](channels.md#channel-delivery), `tg-incident-7`. The gateway commits binding `binding-7` and the outgoing alert job together. The adapter claims the alert job separately, sends it, and reports the result.
4. The permission event `evt-102` can arrive while topic creation is pending. Reuse the pending destination request or binding only for the same agent, session, chat, and parent destination. Merge matching routes into one delivery per destination. Check the current AHP request before showing buttons.
5. The user responds to `req-5`. The gateway checks the channel and binding and forwards the decision. Once the agent resolves it, the gateway queues an update for each destination showing the request.

The resulting bindings could look like this. The first row comes from the
[user-initiated flow](channels.md#opening-a-session).

| Binding      | Agent            | Session      | Chat                      | Destination     |
| ------------ | ---------------- | ------------ | ------------------------- | --------------- |
| `binding-42` | `developer`      | `tests-42`   | `ahp-chat:/tests-chat`    | `tg-tests-42`   |
| `binding-7`  | `infrastructure` | `incident-7` | `ahp-chat:/incident-chat` | `tg-incident-7` |

If no route is authorized, the gateway must not send the event to an
arbitrary default chat. An outstanding request remains discoverable through the
Gateway API in destinations with access to that agent. Removing a binding does not
remove the subscription for future alerts.

## Disconnections and retries

The gateway recovers live state, command outcomes, and pending deliveries
independently.

| Information                                         | Recovery behavior                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------- |
| Current sessions, active turns, pending requests    | Refresh from authoritative state, including work started by another client      |
| Interrupted commands                                | Reconcile saved command records with agent state without repeating actions      |
| Significant events such as alerts and final replies | Retry outbox entries and resume pending events in gateway SQLite                |
| Partial text, progress indicators                   | Rebuild from current state or replace with the complete result                  |
| Deliveries to individual destinations               | Retry unfinished deliveries without resending to destinations already confirmed |

### Command recovery

The gateway keys each SQLite command record by authenticated channel and
`commandId`. Save the originating destination with the command. For retries
and status reads, require the same destination and current agent access
before returning any status or result. Reject reuse with different content.
Keep the record across restarts and binding changes.

1. **Before sending**, validate the target and atomically insert a unique
   `dispatching` record with the payload, agent, binding and pinned chat
   where applicable, and operation-specific identifiers. Allocate the
   unique `turnId` for a new turn now. For a decision, save the original request
   and choice. Only the worker that created the record may send the
   command, once, after commit. Serialize validation and handoff with
   binding and access policy changes.
2. **On response**, persist `accepted` or `rejected` before reporting it.
   Acceptance of a turn only confirms its start. For gateway-local changes
   such as `binding.create`, commit the change and its result together.
3. **On timeout or restart**, treat an interrupted dispatch as `unknown`,
   even if the crash might have preceded the send. Reconcile against
   authoritative state using the saved target and turn or request ID.
   A matching turn proves acceptance. A decision by another client closes
   the request without proving this command succeeded.
4. **If evidence is incomplete**, keep `unknown` visible to the user.
   Neither the gateway nor the adapter may automatically resubmit the
   action with a new ID. Only an explicit new user action after reviewing
   the uncertain outcome can initiate new work.

### Delivery guarantees

**At-least-once delivery** covers valid events from the agent outbox to
the gateway and authorized jobs from the gateway to the adapter. Retry
transient failures until acknowledgement. Progress requires available
storage and eventual recovery of the participants. Stable identities
prevent repeated attempts from creating new logical work.
[Commands](#command-recovery) follow separate rules.

1. **Capture.** The host commits its local state change and immutable event
   together in a [transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html).
   For an external runtime, the guarantee starts when the host records the
   event. A driver with replayable history should reconcile gaps after a
   crash using stable runtime item IDs.
2. **Accept.** In one SQLite transaction the gateway stores the authenticated
   agent ID, event ID, payload, digest, acceptance order, and `pending`
   routing state. Only after commit may it return a [receipt](agent-protocol.md#event-ingress).
   The host keeps its copy until it receives that receipt. If it is lost,
   the gateway recognizes the retry without resetting routing state.
3. **Route.** A gateway worker scans pending events in acceptance order
   per agent, including on startup. In one transaction it checks authorized
   routes, saves all resulting work, and marks the event routed. A crash
   rolls back the entire transaction or leaves all work recoverable.
   Record an explicit no-route outcome if nothing matches. Never wait for
   AHP, a provider, or a topic to become available inside this transaction.
4. **Deliver.** The adapter [claims a job](channels.md#channel-delivery) over
   HTTPS, saves the provider outcome locally, and reports it. The gateway
   commits the terminal result and any dependent work before confirming.
   The adapter keeps unconfirmed results across restarts. A lost response
   can be retried without repeating the provider operation.

Use one stable `deliveryId` per logical job. Enforce uniqueness for content
jobs by agent, event ID, channel, logical destination, and operation.
Merge overlapping routes. Keep only one open destination request for a
given channel, parent, agent, session, and chat.
If an interactive delivery needs a new topic, persist each waiting
delivery against the shared destination request. When that request
succeeds, commit its result, the
binding, and the newly eligible jobs together. A permanent failure must
also resolve dependent work visibly. Other destinations progress independently.

For a final reply, AHP and SSE progress share an opaque message reference
with the delivery job. Use the saved provider mapping to finish the partial
message. A provider operation can still happen twice if it succeeds but
the adapter crashes before saving the result. Use provider idempotency
keys where available. A receipt proves event storage, and a completed job
records provider success. Neither proves the user read the message.

### Recovering the incident

For example, the gateway disconnects after event 100. The agent emits
alert 101 and request 102. Another client resolves the request in event 103.

1. The host retries unconfirmed events as soon as gateway ingress returns.
   The gateway resumes pending events from SQLite independently of AHP. It
   routes alert 101 after checking the route and saves request 102 without
   offering actions until its current state is known.
2. Once the host reopens its tunnel, the gateway can [reconnect through AHP](https://microsoft.github.io/agent-host-protocol/specification/lifecycle.html)
   using `lastSeenServerSeq` and subscriptions if the gateway still
   has the corresponding state. Apply the replay or replacement snapshots.
   After losing that state, initialize a fresh connection. In either case,
   call `listSessions` again and restore subscriptions for active views
   and sessions needing input.
3. Check `SessionState.inputNeeded` before offering buttons. Here the
   request is already resolved. Use the outcome from 103 to display it
   without buttons. Match the agent, session, chat, turn, and tool call
   so a late copy of 102 cannot reopen the decision.

The gateway tracks completion per event and destination. AHP sequence
numbers, event receipts, and job results advance independently.

### Failure checks

| Interruption                                                                            | Expected result                                                                                                   |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Request a private agent's history or command status from the family group.              | The gateway returns no private data, even with a valid session or command ID.                                     |
| Two group members answer the same approval.                                             | Both have permission to answer. The host applies only the first valid decision.                                   |
| Revoke a chat's access while a topic is open and a delivery is queued.                  | Updates stop, old buttons fail, and the adapter cannot claim the queued content.                                  |
| Resolve `req-5` elsewhere, then press its old button while another approval is pending. | The host accepts no second decision for `tc-5`. The new request stays pending.                                    |
| Queue a message, then replace its binding or change the selected default chat.          | The gateway rejects the stale message. Neither chat receives it.                                                  |
| Raise and clear an alert while gateway storage is unavailable. Restart the host.        | The outbox retains both events. The alert can reach the user before AHP reconnects.                               |
| Cut power after the gateway commits `evt-101` but before the host receives the receipt. | Retrying the same payload returns the original receipt. Changing its content produces a conflict.                 |
| Restart after the host drops `evt-101` or during routing.                               | The gateway resumes pending work or finds committed jobs, with one alert per matching destination.                |
| Stop the adapter after it claims a job.                                                 | The same job becomes available after lease expiry. A stale lease cannot overwrite a newer claim.                  |
| Restart the adapter after it saves provider success but before reporting it.            | The adapter reports the saved outcome without sending the message again.                                          |
| Remove a binding before its job is claimed.                                             | The job becomes obsolete. No content is sent to a replacement binding.                                            |
| Lose the response to a successful topic report.                                         | Retrying returns the same binding and creates no second alert job.                                                |
| Disconnect one of two destinations after the other succeeds.                            | Only unfinished work retries. The successful destination receives no new job.                                     |
| Exhaust the gateway queue budget.                                                       | New submissions stay in the host outbox. Accepted work remains intact and can drain.                              |
| Restart after dispatching `turn-8` but before recording the echo. Retry `command-17`.   | The gateway finds the original turn or reports `unknown` if history is incomplete. It never starts a second turn. |
