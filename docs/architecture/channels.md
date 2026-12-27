# Gateway API and Telegram

[Architecture overview](../architecture.md) · [Components](components.md) · [Agent protocol](agent-protocol.md) · [Routing](routing.md)

A channel adapter presents conversations to people. The gateway owns access
checks and routing. It accepts agent tunnels, acts as the AHP client,
and receives agent events over HTTPS. The Telegram application receives
authorized work through the Gateway API and its own JetStream consumer.

## Gateway API responsibilities

Channel clients use JSON over HTTPS with GET for reads and POST for commands.
The gateway validates a [bearer token](https://www.rfc-editor.org/rfc/rfc6750.html#section-2.1)
on each request, including SSE connections. Web and CLI tokens identify
a user. A separate service token identifies the adapter and limits it to
its own channel. The bot token is used exclusively with Telegram.

For actions on behalf of a person, the adapter verifies the sender from the
bot update and passes an opaque account reference. The gateway resolves
the linked user, verifies the destination, and checks that user's rights.
The adapter cannot choose a gateway user ID or act for a different channel.
Delivery operations use the service identity and the assigned job.

| User intent                 | Example calls                               | What the gateway does                                                   |
| --------------------------- | ------------------------------------------- | ----------------------------------------------------------------------- |
| Find work                   | `agent.list`, `session.list`, `session.get` | Filter agents, session metadata, and history by access                  |
| Start a conversation        | `session.create`                            | Ask a capable agent to create a session                                 |
| Show or hide a session here | `binding.create`, `binding.remove`          | Add or remove a route to this destination                               |
| Choose notifications        | `subscription.list`, `subscription.update`  | Select authorized destinations and event filters                        |
| Send or redirect work       | `message.send`, `turn.steer`, `turn.cancel` | Resolve the binding and verify the user's rights and agent capabilities |
| Follow progress             | `events.subscribe`                          | Stream authorized updates for display                                   |
| Review pending actions      | `request.list`, `request.respond`           | Return outstanding requests and forward a decision to its source        |

Clients open `GET /events` as an authenticated
[SSE stream](https://html.spec.whatwg.org/multipage/server-sent-events.html).
The web client uses streaming `fetch` to send the Authorization header.
Each connection starts with current authorized state and continues with
changes since that snapshot. The gateway buffers changes during the handoff.
The adapter receives only progress for authorized bindings on its channel.
Disconnecting ends the stream and leaves saved notification subscriptions
and queued deliveries intact.

## Telegram deployment

Deploy `apps/telegram` independently of `apps/gateway`. The Telegram process
runs one bot and keeps the bot token, polling offset, topic and message
mappings, callbacks, and job results in its own environment. It restores
[adapter state](routing.md#state-ownership) from its own SQLite database.
Restarting the adapter leaves AHP connections and the Web and CLI interfaces
available.

The adapter uses outbound [long polling](https://core.telegram.org/bots/api#getupdates)
without a public webhook. It records each update and the work to perform
before advancing the polling offset. It deduplicates incoming updates by
bot and `update_id`. Telegram retains [incoming updates](https://core.telegram.org/bots/api#getting-updates)
for at most 24 hours. When forwarding an update, the adapter reuses a
stable command ID across retries. The gateway deduplicates commands by
adapter and command ID before dispatching to an agent.

## Channel delivery

The gateway publishes an opaque job reference to
`channels.telegram.deliveries` on the [delivery stream](components.md#nats-jetstream).

```json
{
  "version": 1,
  "deliveryId": "delivery-101"
}
```

The following operations belong to the authenticated Gateway API. Their
names illustrate the shared contract in `packages/channel-protocol`.

| Operation           | Responsibility                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------ |
| `delivery.get`      | Verify job ownership and current access. Return the authorized task or indicate that it is no longer needed. |
| `delivery.complete` | Record the destination reference or successful send for this job. Repeated reports return the saved result.  |
| `delivery.fail`     | Report a broken destination or other permanent failure so the gateway can stop retries and update the route. |

A task can request a destination or ask the adapter to send or update
content. For the [infrastructure alert](routing.md#routing-an-incident),
the gateway first requests a destination under `tg-personal`. The adapter
fetches `delivery-101` and receives the following task.

```json
{
  "type": "destination.ensure",
  "deliveryId": "delivery-101",
  "parent": "tg-personal",
  "agentId": "infrastructure",
  "sessionId": "incident-7",
  "title": "Payment service memory usage"
}
```

The adapter creates or reuses the topic for that parent and session,
then reports its opaque reference over HTTPS.

```json
{
  "type": "delivery.complete",
  "deliveryId": "delivery-101",
  "destination": "tg-incident-7"
}
```

The gateway saves the binding before queuing the alert as a separate job.
The adapter records each provider result locally before reporting it.
It acknowledges the JetStream job once the gateway confirms the result
or says the job is obsolete. [Retries](routing.md#publication-and-acknowledgement)
reuse the same delivery ID.

## Proposed Telegram experience

The [operator has already contacted the bot](https://core.telegram.org/bots#how-are-bots-different-from-users)
and linked the private chat. The bot has [private chat topics](https://core.telegram.org/bots/api#createforumtopic)
enabled. This lets the adapter create a topic for an alert before the
operator has opened that session. The main chat is for discovery and
account-wide actions. A bound topic selects a session for ordinary replies.

```text
Agent Gateway
  General
    /agents       Choose an available agent
    /sessions     Find existing conversations
    /new          Start a conversation
    /attach       Show an existing session in a topic
    /pending      Review unanswered requests

  Developer - Authentication tests
    Operator: Why is the authentication test failing?
    Developer: The fixture still uses the old token format.

  Infrastructure - Payment service memory usage
    Memory usage grew from 400 MB to 1.8 GB in two hours.
    Collect a diagnostic snapshot of the payment service?
    [Allow] [Deny]
```

The Telegram adapter owns the mapping from a linked sender to a provider
user ID and from a destination to a bot, chat, and topic. It also tracks
which provider message to edit when a response grows or a request expires.
Bot credentials and callback payloads stay inside this adapter.

## Opening a session

The operator chooses `developer` and `tests-42` from the session list. The
gateway checks access before exposing any history. The adapter opens or
reuses a topic, represented here as `tg-tests-42`, and requests a binding.

```json
{
  "type": "binding.create",
  "commandId": "command-16",
  "account": "tg-operator",
  "destination": "tg-tests-42",
  "agentId": "developer",
  "sessionId": "tests-42"
}
```

The operator can now send a message without repeating the agent or session ID.
The adapter associates the incoming update with the authenticated channel
account. The gateway resolves that account to the operator and checks access
on each action. Display names and text supplied in the chat cannot establish
identity.

```json
{
  "type": "message.send",
  "commandId": "command-17",
  "account": "tg-operator",
  "destination": "tg-tests-42",
  "text": "Why is the authentication test failing?"
}
```

The gateway resolves the binding to `(developer, tests-42)` and dispatches
[`chat/turnStarted`](agent-protocol.md#a-user-sends-a-message) to the
session's default AHP chat. The host sees the chat URI and user message.
Telegram destination identifiers stay in the adapter.

```text
Operator       apps/telegram          Gateway              Developer       JetStream
   | send text        |                  |                      |              |
   |----------------->| message.send     |                      |              |
   |                  |----------------->| resolve binding      |              |
   |                  |                  |--- dispatchAction -->|              |
   |                  |                  |<--- accepted echo ---|              |
   |                  |<-- SSE progress -|<----- tool events ---|              |
   |<--- edit reply --|<-- SSE text -----|<---- chat/delta -----|              |
   |                  |                  |<- chat/turnComplete -|              |
   |                  |                  |<- POST agent event --|              |
   |                  |                  |----------- publish ---------------->|
   |                  |                  |<----------- PubAck -----------------|
   |                  |                  |--- event receipt --->|              |
   |                  |                  |<--------- final reply event --------|
   |                  |                  |--------- queue delivery ----------->|
   |                  |<----------------- delivery ID -------------------------|
   |                  |-- delivery.get ->|                      |              |
   |                  |<-- final text ---|                      |              |
   |<--- final reply -|                  |                      |              |
   |                  |- report result ->|                      |              |
   |                  |<-- confirmed ----|                      |              |
   |                  |---------------------- ACK job ------------------------>|
```

The diagram starts after the developer host has opened its reverse tunnel.
It shows one possible arrival order. The host submits the final reply via
[`POST /api/agent/events`](agent-protocol.md#event-ingress). The gateway
publishes the event and its consumer matches the reply to the live turn
and response part. The adapter can combine
multiple deltas into one edit and replace the partial response with the
final text. Late deltas cannot overwrite that reply. If the agent cannot
stream, show the completed response when it arrives. Binding a saved
session does not implicitly resume execution. If live attachment is
unavailable, the UI should clearly identify the view as saved history.

## Answering an agent

In the [incident flow](routing.md#routing-an-incident), an alert creates
a route before the operator sends a message. The adapter renders the choices
for `req-5` as buttons and maps each callback to the original destination
and request. It forwards the selected choice under the sender's current
account.

```json
{
  "type": "request.respond",
  "commandId": "command-18",
  "account": "tg-operator",
  "destination": "tg-incident-7",
  "requestId": "req-5",
  "decision": "allow"
}
```

The gateway verifies the user's rights and checks that the request is
still pending in the bound session and the choice is valid. It maps
`req-5` to the [AHP tool confirmation](agent-protocol.md#an-agent-contacts-a-person)
and dispatches `chat/toolCallConfirmed` to the originating chat. The host
rejects a second decision. Once the request resolves, the gateway queues
an update and the adapter replaces the buttons with the outcome. A stale
callback should show the current outcome without repeating the action.

If a topic disappears, the adapter reports the broken destination. The
operator can bind the existing session again. Channel failures must not
cancel turns, resolve pending requests, or redirect private messages to
another chat.
