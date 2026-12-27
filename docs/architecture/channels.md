# Gateway API and Telegram

[Architecture overview](../architecture.md) · [Components](components.md) · [Agent protocol](agent-protocol.md) · [Routing](routing.md)

A channel adapter presents conversations to the user. The gateway owns access
checks and routing. It accepts agent tunnels, acts as the AHP client,
and receives agent events over HTTPS. The Telegram application receives
authorized work by long polling the Gateway API over HTTPS.

## Gateway API responsibilities

Channel clients use JSON over HTTPS with GET for reads and POST for commands.
The gateway validates the adapter's [bearer token](https://www.rfc-editor.org/rfc/rfc6750.html#section-2.1)
on each request, including SSE connections. The token identifies one
registered channel. The bot token is used exclusively with Telegram.

The adapter verifies the sender and resolves the originating destination
from the provider update. Every interactive request, including discovery,
history, and SSE, carries this destination. The gateway derives the channel
from the service token and enforces [destination access](routing.md#destination-access).
The adapter is trusted to identify the chat. The gateway receives no
provider user IDs. Delivery workers use the channel identity and the
destination recorded on each job.

| User intent                 | Example calls                               | What the gateway does                                            |
| --------------------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| Find work                   | `agent.list`, `session.list`, `session.get` | List agents and retrieve session metadata and history            |
| Start a conversation        | `session.create`                            | Ask a capable agent to create a session                          |
| Show or hide a session here | `binding.create`, `binding.remove`          | Add or remove a route to this destination                        |
| Choose notifications        | `subscription.list`, `subscription.update`  | Select authorized destinations and event filters                 |
| Send or redirect work       | `message.send`, `turn.steer`, `turn.cancel` | Resolve the binding and check the channel and agent capabilities |
| Follow progress             | `events.subscribe`                          | Stream authorized updates for display                            |
| Review pending actions      | `request.list`, `request.respond`           | Return outstanding requests and forward a decision to its source |
| Check a previous command    | `command.get`                               | Read the status of a command from this destination               |

Commands on an existing binding carry its original `bindingId` and
`destination`. The gateway checks both against the authenticated channel
and [pinned target](routing.md#identity-and-relationships). This applies
to messages, steering, cancellation, decisions, and binding removal.
Steering and cancellation must also identify the intended turn.
Reject stale targets and ask the user to reopen the session.

Clients open `GET /events?destination=tg-personal` for that chat as an authenticated
[SSE stream](https://html.spec.whatwg.org/multipage/server-sent-events.html).
Each connection starts with current authorized state and continues with
changes since that snapshot. The gateway buffers changes during the handoff.
The stream covers only authorized bindings in the requested chat or topic.
Disconnecting ends the stream and leaves saved notification subscriptions
and queued deliveries intact.

## Administrative access

Serve the [admin UI](components.md#administration) and its Gateway API
routes under one hostname, for example `admin.example.com` and
`admin.example.com/api/admin/*`. Protect the entire hostname with one
[Cloudflare Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/).
Use a single [Allow policy](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)
for the administrator's exact email address. Cloudflare handles sign-in. The gateway
has no login form, user directory, or role checks.

Keep the origin private and expose administrative routes only through this
hostname. On every administrative request, the gateway
[validates the Access JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
from `Cf-Access-Jwt-Assertion`, checking its signature, team issuer, admin
application audience, and validity period. Reject missing or invalid tokens.
Agent and adapter credentials cannot authorize administrative operations.
The [optional service token](components.md#optional-http-headers) for agent
ingress is independent of the administrator's browser sign-in.

The administrator can inspect sessions across all agents and set the
agent allowlist for each chat. A channel token cannot grant access,
including through a binding or subscription change.

The gateway validates configuration changes against registered agents,
channels, and destinations before saving them. Rejected changes leave the
previous configuration in effect. After a successful save, the gateway
returns the effective settings and applies them to subsequent requests
and routing decisions. It rechecks active streams and queued deliveries
when channel or destination settings change. The UI shows a new enrollment
link once. Subsequent reads omit its token.

## Telegram deployment

Deploy `apps/telegram` independently of `apps/gateway`. The Telegram process
runs one bot and keeps the bot token, polling offset, topic and message
mappings, callbacks, and job results in its own environment. It restores
[adapter state](routing.md#state-ownership) from its own SQLite database.
Restarting the adapter leaves AHP connections and the Web and CLI interfaces
available.

Configure a mapping from each allowed Telegram chat to a gateway destination
for this bot. Check incoming messages and button callbacks against the mapping.

- **Private chat.** Match both the private chat ID and the configured
  Telegram user ID. Each private conversation has its own destination.
- **Group.** Check the group ID and verify that the sender is a member.
  All members have equal access in the group, including approvals.
  Membership grants no access in private chats. In a group without topics, bind the group
  itself to at most one active session at a time.

Reject unknown chats and unverifiable updates. Never select a destination
from user-supplied command text. Send notifications only to mapped chats
and their verified topics. A first message cannot register a chat.

The adapter uses outbound [long polling](https://core.telegram.org/bots/api#getupdates)
without a public webhook. It records each update and the work to perform
before advancing the polling offset. It deduplicates incoming updates by
bot and `update_id`. Telegram retains [incoming updates](https://core.telegram.org/bots/api#getting-updates)
for at most 24 hours. The saved work includes the original command ID,
payload, and binding ID for each bound update. Never
look up a replacement binding on retry. If the topic has no verified
mapping, ask the user to reopen the session. Use a fresh topic when
replacing a binding so delayed Telegram updates cannot cross routes.

After a lost HTTP response the adapter can retry the identical command
or query `command.get`. Follow [command recovery](routing.md#command-recovery).
Show an `unknown` outcome as “This action may have run. Check the session
before trying again.” Never turn a timeout into a new command.

## Channel delivery

The adapter uses authenticated HTTPS POSTs for delivery. It long polls
`delivery.claim` independently of Telegram's incoming update poll and
the SSE connection. The gateway derives the channel from the service
token. The adapter has no access to the gateway database or raw agent events.

| Operation           | Responsibility                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| `delivery.claim`    | Lease one eligible job for this channel and return its task, or return an empty response when the wait expires. |
| `delivery.complete` | Record a successful provider operation and any destination reference.                                           |
| `delivery.fail`     | Release a transient failure for delayed retry or record a permanent failure and its reason.                     |

### Claiming work

```json
{
  "type": "delivery.claim",
  "waitSeconds": 20
}
```

Wait outside the database transaction. When work is available, select a
due job and reserve it atomically in SQLite. Check channel status,
destination access to the agent, the original binding or subscription, and any
pending decision before returning content. Hold work while required
state is unavailable. Mark obsolete work explicitly and never redirect
it. A disabled channel receives no new leases.

Only one lease may be current per job. Commit a fresh opaque `leaseId`
and a gateway-controlled expiry before replying. A lost claim response
or a crashed adapter leaves the job eligible after expiry, even across a
gateway restart. Reclaim it with the same `deliveryId` and a new lease.
Start a provider call only if the remaining lease covers its timeout.
If the lease is too short, let it expire and reclaim the job.

For the [infrastructure alert](routing.md#routing-an-incident), the first
claim returns a request to create a destination under `tg-personal`.

```json
{
  "type": "destination.ensure",
  "deliveryId": "delivery-101",
  "leaseId": "lease-1",
  "expiresAt": "2026-12-27T10:01:00Z",
  "parent": "tg-personal",
  "agentId": "infrastructure",
  "sessionId": "incident-7",
  "chat": "ahp-chat:/incident-chat",
  "title": "Payment service memory usage"
}
```

### Reporting outcomes

Serialize attempts for each `deliveryId` locally. Before contacting the
provider, check the adapter's SQLite database for a saved terminal
outcome. For this destination request, create or reuse the topic for the
parent, agent, session, and chat. Save the outcome and opaque destination
reference before reporting them under the current lease.

```json
{
  "type": "delivery.complete",
  "deliveryId": "delivery-101",
  "leaseId": "lease-1",
  "destination": "tg-incident-7"
}
```

The gateway checks the authenticated channel, delivery ID, and lease in
the same transaction that applies the outcome. Recheck route authority
before creating a binding or releasing dependent work. A withdrawn route
cannot be restored by a late report. For this job, commit the result,
`binding-7`, and the alert job together. Return the binding ID only after
commit. The adapter saves the mapping before accepting replies.

- Retry an unconfirmed report after a timeout or restart. For an already
  committed report, return its saved result to the authorized caller
  even if the lease has since expired. Reject conflicting reports.
- Reject a new report under an expired or superseded lease. On reclaim,
  report a saved terminal outcome under the new lease without repeating
  the provider action. Discard pending reports only after confirmation
  or explicit notice that the job is obsolete.
- For a transient error, `delivery.fail` with `retryable: true` records the
  failed attempt, releases the lease, and schedules a delayed retry with
  capped exponential backoff and jitter. Deduplicate this report by
  `(deliveryId, leaseId)`. It does not complete the job.
- For permanent failure, persist and report the reason with
  `retryable: false`. Commit a terminal failure, flag a broken destination
  when applicable, and expose the failure to the user. Never retry
  completed, permanently failed, or obsolete jobs.

For example, the topic exists but Telegram temporarily rejects the
subsequent alert. The adapter reports the failure for the alert job.

```json
{
  "type": "delivery.fail",
  "deliveryId": "delivery-102",
  "leaseId": "lease-2",
  "retryable": true,
  "reason": "rate_limited"
}
```

See [delivery guarantees](routing.md#delivery-guarantees) for the limits
of deduplication at the provider boundary.

## Proposed Telegram experience

In this private chat example, the [user has already contacted the bot](https://core.telegram.org/bots#how-are-bots-different-from-users)
from the configured account. The bot has [private chat topics](https://core.telegram.org/bots/api#createforumtopic)
enabled. This lets the adapter create a topic for an alert before the
user has opened that session. Use the main chat to discover allowed
agents and manage subscriptions. A bound topic selects a session for ordinary replies.

```text
Agent Gateway
  General
    /agents       Choose an available agent
    /sessions     Find existing conversations
    /new          Start a conversation
    /attach       Show an existing session in a topic
    /pending      Review unanswered requests

  Developer - Authentication tests
    User: Why is the authentication test failing?
    Developer: The fixture still uses the old token format.

  Infrastructure - Payment service memory usage
    Memory usage grew from 400 MB to 1.8 GB in two hours.
    Collect a diagnostic snapshot of the payment service?
    [Allow] [Deny]
```

The Telegram adapter maps each destination to a bot, chat, and topic.
It tracks which message to edit when a response grows or a request expires.
Bot credentials and callback payloads stay inside this adapter.

## Opening a session

The user chooses `developer` and `tests-42` from the session list. The
gateway verifies access from `tg-personal` before returning history.
The adapter opens or reuses a topic under `tg-personal`, represented here
as `tg-tests-42`, and requests a binding.

```json
{
  "type": "binding.create",
  "commandId": "command-16",
  "parent": "tg-personal",
  "destination": "tg-tests-42",
  "agentId": "developer",
  "sessionId": "tests-42",
  "chat": "ahp-chat:/tests-chat"
}
```

The gateway checks the parent's access to `developer` and the selected
default chat. It records the topic under that parent and returns `binding-42`
as the binding ID. The adapter stores it with the topic and verifies the
sender and chat on every update. The user can now send a message.

```json
{
  "type": "message.send",
  "commandId": "command-17",
  "bindingId": "binding-42",
  "destination": "tg-tests-42",
  "text": "Why is the authentication test failing?"
}
```

The gateway validates `binding-42`, records `command-17` with `turn-8`, and dispatches
[`chat/turnStarted`](agent-protocol.md#a-user-sends-a-message) to the
pinned chat `ahp-chat:/tests-chat`. The host sees the chat URI and user message.
Telegram destination identifiers stay in the adapter.

```text
User           apps/telegram          Gateway              Developer
   | send text        |                  |                      |
   |----------------->| message.send     |                      |
   |                  |----------------->| check binding        |
   |                  |                  | commit command       |
   |                  |                  |--- dispatchAction -->|
   |                  |                  |<--- accepted echo ---|
   |                  |<-- SSE progress -|<----- tool events ---|
   |<--- edit reply --|<-- SSE text -----|<---- chat/delta -----|
   |                  |                  |<- chat/turnComplete -|
   |                  |                  |                      | save outbox entry
   |                  |                  |<- POST agent event --|
   |                  |                  | commit pending event |
   |                  |                  |--- stored receipt -->| remove entry
   |                  |                  | commit delivery job  |
   |                  |- delivery.claim >|                      |
   |                  |                  | commit lease         |
   |                  |<-- leased job ---|                      |
   |<--- final reply -|                  |                      |
   |                  | save result      |                      |
   |                  |delivery.complete>|                      |
   |                  |                  | commit result        |
   |                  |<-- confirmed ----|                      |
```

The diagram starts after the developer host has opened its reverse tunnel.
It shows one possible arrival order. The host submits the final reply via
[`POST /api/agent/events`](agent-protocol.md#event-ingress). The gateway
matches the saved reply to the live turn and response part. The adapter can combine
multiple deltas into one edit and replace the partial response with the
final text. Late deltas cannot overwrite that reply. If the agent cannot
stream, show the completed response when it arrives. Binding a saved
session does not implicitly resume execution. If live attachment is
unavailable, the UI should clearly identify the view as saved history.

## Answering an agent

In the [incident flow](routing.md#routing-an-incident), an alert creates
a route before a user sends a message. The adapter renders the choices
for `req-5` as buttons and stores the original destination, binding ID,
request ID, and choice for each callback. It verifies the sender, originating
chat, topic, and message before forwarding the stored choice.

```json
{
  "type": "request.respond",
  "commandId": "command-18",
  "bindingId": "binding-7",
  "destination": "tg-incident-7",
  "requestId": "req-5",
  "decision": "allow"
}
```

The gateway verifies that the original binding is active and that the
exact request is still pending in its pinned chat with the same action,
arguments, and choices shown to the user.
It rejects a stale or unsupported decision. For a valid choice it maps
`req-5` to the [AHP tool confirmation](agent-protocol.md#an-agent-contacts-a-person)
and dispatches `chat/toolCallConfirmed` to the originating chat. The host
rejects a second decision. Once the request resolves, the gateway queues
an update and the adapter replaces the buttons with the outcome. A stale
callback should show the outcome only if still authorized. Otherwise,
indicate that the button expired. Neither case repeats the action.

If a topic disappears, the adapter reports the broken destination. The
user can bind the existing session again. Channel failures must not
cancel turns, resolve pending requests, or redirect private messages to
another chat.
