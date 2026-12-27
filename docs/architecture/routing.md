# Session state and routing

[Architecture overview](../architecture.md) · [Components](components.md) · [Agent protocol](agent-protocol.md) · [Channels](channels.md)

The gateway keeps enough state to route a reply to the correct agent and
recover after a disconnect. The agent remains responsible for what happens
inside a conversation.

## State ownership

| Owner               | Authoritative data                                                                                     | What the gateway can recover                      |
| ------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| Agent or Agent Host | Local agent key, sessions, history, active turns, outstanding requests, outcomes, unconfirmed events   | Refresh current state through AHP                 |
| NATS JetStream      | Agent events and channel jobs awaiting acknowledgement, durable consumer state                         | Resume each consumer independently                |
| Gateway             | Defaults, agent and channel registrations, destinations, bindings, subscriptions, delivery progress    | Restore from the gateway's own durable storage    |
| Channel adapter     | Provider account, topic, message and callback mappings, polling offset, processed updates, job results | Restore from the adapter's own persistent storage |

The gateway stores [configuration](components.md#administration),
routing state, processed event IDs, outgoing jobs,
and delivery progress in its own SQLite database. The Telegram application
has a separate SQLite database and exclusive access to its provider
mappings. They exchange opaque identifiers through the
[channel contract](channels.md#channel-delivery).

The gateway stores registrations independently of active tunnels. The host
keeps its key and outgoing events on persistent storage. When gateway ingress
is offline, new events wait on the host. JetStream retains accepted events
while routing is offline and delivery jobs while the adapter is offline.

## Identity and relationships

```text
Agent ---- Session ---- Default chat ---- Turn
              |                            |
              |                            +---- Messages and tool activity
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
different conversations. A session binding follows its default chat.

The pair `(agentId, eventId)` identifies an event across retries. A Gateway API
request ID identifies a decision within a session. The gateway maps
`req-5` to the originating AHP chat, turn, and tool call. It can recover
that mapping from the saved delivery record after a restart.

A **binding** connects a session to a destination. A **subscription** selects
events by agent and event type, including those from unbound sessions.
The [configuration example](components.md#gateway-routing-policy) routes
attention and permission events from `infrastructure` to `tg-personal`.
A binding can exist without a subscription, and vice versa. AHP channel
subscriptions control which state the gateway observes. They confer no
delivery rights and do not limit which events JetStream receives.

## Routing an incident

The [incident example](agent-protocol.md#an-agent-contacts-a-person) starts
with no Telegram topic for `(infrastructure, incident-7)`.

1. The gateway records the new session. Session discovery alone need not send a notification.
2. The attention event `evt-101` matches the subscription for `tg-personal`. The gateway checks the channel and destination and queues a destination request for `tg-personal` with ID `delivery-101`.
3. The adapter creates or reuses the topic and [reports its reference](channels.md#channel-delivery), `tg-incident-7`. The gateway commits the binding and the outgoing alert job together. The adapter sends the alert and reports the result.
4. The permission event `evt-102` can arrive while topic creation is pending. Reuse the pending destination request or the resulting binding for this session and parent destination. Merge the subscription and binding routes into one delivery per destination. Check the current AHP request before showing buttons.
5. The owner responds to `req-5`. The gateway checks the channel and binding and forwards the decision. Once the agent resolves it, the gateway queues an update for each destination showing the request.

The resulting bindings could look like this. The first row comes from the
[user-initiated flow](channels.md#opening-a-session).

| Agent            | Session      | Destination     | Created by                              |
| ---------------- | ------------ | --------------- | --------------------------------------- |
| `developer`      | `tests-42`   | `tg-tests-42`   | The owner selected an existing session  |
| `infrastructure` | `incident-7` | `tg-incident-7` | The adapter opened a topic for an alert |

If no route is authorized, the gateway must not send the event to an
arbitrary default chat. An outstanding request remains discoverable to the
owner through the Gateway API. Removing a binding does not
remove the subscription for future alerts.

## Disconnections and retries

Recovery has two independent parts. The gateway needs to know what is
happening **now** and what someone still needs to **receive**.

| Information                                         | Recovery behavior                                                               |
| --------------------------------------------------- | ------------------------------------------------------------------------------- |
| Current sessions, active turns, pending requests    | Refresh from authoritative state, including work started by another client      |
| Significant events such as alerts and final replies | Resume the durable JetStream consumer                                           |
| Partial text, progress indicators                   | Rebuild from current state or replace with the complete result                  |
| Deliveries to individual destinations               | Retry unfinished deliveries without resending to destinations already confirmed |

### Publication and acknowledgement

1. **Agent to gateway.** The host saves its state change and outgoing
   event in the same transaction using a [transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html).
   It posts the event to [gateway ingress](agent-protocol.md#event-ingress).
   Ingress selects the subject from the authenticated agent ID, sets
   `Nats-Msg-Id` to `<agentId>:<eventId>`, and waits for a JetStream
   [publish acknowledgement](https://docs.nats.io/learn/jetstream/publishing)
   (`PubAck`) before returning the receipt. The host removes the local
   entry only after a matching receipt. On timeout, lost response, or
   transient failure, it retries with the same event ID.
2. **JetStream to gateway consumer.** The gateway pulls from its [durable consumer](components.md#nats-jetstream).
   It records the event identity and all pending delivery work, including
   content and routing data for retries, in [one SQLite transaction](https://www.sqlite.org/transactional.html).
   Only then does it [acknowledge the message](https://docs.nats.io/learn/jetstream/delivery-and-acknowledgment).
   On redelivery, it acknowledges an already committed event without
   scheduling the same work again. This also covers duplicate publications
   outside JetStream's deduplication window.
3. **Gateway to adapter.** The gateway publishes each saved job reference
   to the channel's delivery queue using its stable `deliveryId` as
   `Nats-Msg-Id`. Retry publication until `PubAck`. The job stays pending
   in the gateway until it receives the adapter's result. The gateway
   rechecks the channel, destination, binding, and request state when serving a job.
4. **Adapter to provider.** The adapter [fetches the job](channels.md#channel-delivery)
   and performs the provider operation. It saves the outcome by delivery ID,
   reports it to the gateway, and acknowledges the job after the gateway
   confirms the report. On redelivery it reuses a saved result. Transient
   errors leave the job available for retry. A permanent failure is reported
   and acknowledged once recorded.

AHP and SSE drive live displays. For a final reply, the gateway assigns
the same opaque message reference to live progress and the delivery job.
The adapter uses its saved provider mapping to finish the partial message.
A provider operation can still be duplicated if it succeeds before the
adapter can persist its result.

### Recovering the incident

For example, the gateway disconnects after event 100. The agent emits
alert 101 and request 102. Another client resolves the request in event 103.

1. The host retries unconfirmed events as soon as gateway ingress returns.
   The gateway resumes its JetStream consumer independently of AHP. It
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

The gateway tracks completion per event and destination. JetStream
acknowledgements for agent events and for delivery jobs are independent
of AHP sequence numbers and of one another.
If a dispatched action's echo was lost, check the recovered chat for its
turn or request outcome before submitting work again.
