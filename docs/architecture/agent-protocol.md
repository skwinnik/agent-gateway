# Agent protocol

[Architecture overview](../architecture.md) · [Components](components.md) · [Routing](routing.md) · [Channels](channels.md)

## Protocol choice

Every agent initiates an outbound WSS tunnel to the gateway. The transport
and application roles are independent. The gateway accepts the WebSocket
and acts as the [Agent Host Protocol (AHP)](https://microsoft.github.io/agent-host-protocol/specification/overview.html)
client inside it. The agent opens the socket and serves AHP. The relay
carries an [ordered bidirectional stream](https://microsoft.github.io/agent-host-protocol/specification/transport.html)
of standard JSON-RPC 2.0 messages. Session discovery, live attachment,
turn progress, human input, and state recovery use unmodified AHP. A host
can use [Agent Client Protocol (ACP)](https://agentclientprotocol.com/protocol/v1/overview)
to drive a runtime locally.

AHP [root notifications](https://microsoft.github.io/agent-host-protocol/specification/root-channel.html)
are ephemeral, and replay can fall back to current snapshots. An alert
raised and cleared during a disconnect could disappear from that view.
The agent therefore posts significant events to the gateway over HTTPS.
Registration and event submission are separate from AHP. Agent Hosts and
native agents use the same three endpoints on the enrolled gateway origin.

| Endpoint                   | Initiator | Purpose                                                                       |
| -------------------------- | --------- | ----------------------------------------------------------------------------- |
| `POST /api/agent/register` | Agent     | Exchange the one-time token and a certificate signing request for an identity |
| `GET /api/agent/tunnel`    | Agent     | Upgrade to WSS and serve AHP on the established tunnel                        |
| `POST /api/agent/events`   | Agent     | Submit one event and wait for a durable gateway receipt                       |

## Registration

1. The agent reads the [one-time link](components.md#gateway-registry),
   verifies the gateway's TLS certificate, and generates a local key pair.
   It sends the token in the HTTPS request body with a certificate signing
   request. The private key stays on the agent.
2. The gateway checks the token's expiry and proof of key possession.
   It atomically consumes the token and registers a new stable agent ID
   bound to the public key. An expired or reused token cannot register
   an agent. The response includes the assigned ID and client certificate.
3. The host persists its credentials. For each tunnel upgrade and event
   POST it proves possession of the registered key using
   [HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421.html).
   The signature's key ID selects the registered certificate. The gateway
   checks that the registration and certificate are valid, verifies the
   signed method, public authority, and path, and enforces a short validity
   window and single-use nonce. For event POSTs it also verifies the signed
   content digest against the request body. Retries use fresh signatures.
   The agent ID comes from the verified registration.

This proof works through a TLS-terminating proxy. The proxy must preserve
the signed request components. [Optional access headers](components.md#optional-http-headers)
are independent of the agent's identity and also apply to registration.

## Establishing a connection

1. The agent opens `wss://gateway.example.com/api/agent/tunnel`. After
   authenticating the upgrade, the gateway associates the live tunnel with
   the registered agent ID. A new authenticated tunnel supersedes the
   previous connection for that identity.
2. On the first connection, the gateway sends AHP `initialize`
   with supported versions, a client ID, and an initial subscription to
   `ahp-root://`. It checks the negotiated version and capabilities.
3. The gateway calls `listSessions`, follows root catalogue notifications,
   and subscribes to sessions that need observation or report pending
   input. It offers the current `defaultChat` URI for new interactive
   bindings and follows the [pinned chat](routing.md#identity-and-relationships)
   for each existing binding.

If the tunnel closes, the host keeps the runtime alive and reconnects
with backoff and its saved identity. The gateway then
[resynchronizes AHP state](routing.md#recovering-the-incident). Event
submission and [delivery jobs](channels.md#channel-delivery) continue
independently of the tunnel. Only the gateway selects destinations.

## Operations

AHP channels are resources identified by URI. The gateway translates its
own API calls into AHP requests and actions. It checks the channel and
runtime support before exposing an operation.

| Intent                       | AHP operation or state                                                                               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| Discover agents and sessions | Root state, `listSessions`, `root/sessionAdded`, `root/sessionSummaryChanged`, `root/sessionRemoved` |
| Start a conversation         | `createSession`, then follow the session until it is ready                                           |
| Observe work or read history | `subscribe` to the session and chat, `fetchTurns` for older turns, `unsubscribe` to detach           |
| Send input or cancel work    | Dispatch `chat/turnStarted` or `chat/turnCancelled`                                                  |
| Find pending decisions       | Read `SessionState.inputNeeded`                                                                      |
| Answer a request             | Dispatch `chat/toolCallConfirmed` or `chat/inputCompleted` to the originating chat                   |
| Recover current state        | `reconnect` with the last seen server sequence and subscriptions, or initialize afresh               |

Reading a transcript, continuing a saved conversation, and observing
an active turn are distinct capabilities. Subscribing to an active chat
must never start a second execution. Detaching leaves the runtime running.

### Human interaction tools

The driver provides tools for contacting a person whether a user message
or an external trigger started the work. Each driver chooses the tool
names and how to implement and expose them in its runtime. The following
three intents have the same meaning across drivers.

| Intent              | Example                                         | Expected behavior                                                                                                                             |
| ------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Send a notification | “The backup finished.”                          | Deliver a single message without opening a topic or creating a binding. The agent continues.                                                  |
| Request attention   | “Disk space is low. I'm checking what changed.” | Open or reuse a conversation where the person can reply. The agent can continue without an answer.                                            |
| Ask a question      | “Which backup should I restore?”                | Present the question in an interactive conversation. The agent waits for the pending request to resolve before continuing the dependent work. |

The agent supplies the message or question. The driver identifies the
originating session and, for interactive requests, the chat. The Agent
Host records the intent in the event it saves to its [outbox](#event-ingress).
The gateway applies [routing rules](routing.md#routing-human-interactions)
to select authorized destinations.

An explicit request for attention produces `attention.requested`.
Completing a turn alone does not request attention. For a question, the
driver exposes the pending input request through AHP. The gateway returns
the answer to that request in the originating chat. A delivery receipt
cannot resolve the question. [Tool approvals](#tool-approvals) remain a
separate decision.

### Tool approvals

AHP allows a running tool to [request confirmation again](https://microsoft.github.io/agent-host-protocol/reference/chat.html#chat-toolcallready).
The standard answer identifies the call but carries no confirmation
sequence number. The gateway therefore supports only one immutable
pre-execution decision per `(agent, session, chat, turnId, toolCallId)`.

- Agent Hosts and native agents must enforce this limit across clients,
  reconnects, and restarts. Never reuse that identity for a new decision
  or change the action, arguments, or choices behind an existing prompt.
- The host must atomically check that the exact call is awaiting that
  decision and record the winning choice before allowing execution.
  Reject stale or competing answers. If the outcome cannot be recovered,
  keep the call blocked.
- A driver that needs another approval must issue a distinct tool call
  with a fresh ID or stop and require local review. Never reopen the old
  call for approval. Drivers unable to enforce this rule must disable
  remote approval. Result confirmations also require local review.

## A user sends a message

The [Telegram binding](channels.md#opening-a-session) selects the developer
session `tests-42` and chat `ahp-chat:/tests-chat`. The gateway subscribes
to that chat, [persists the command and turn ID](routing.md#command-recovery),
and submits the user's message as a [chat action](https://microsoft.github.io/agent-host-protocol/reference/chat.html).

```json
{
  "jsonrpc": "2.0",
  "method": "dispatchAction",
  "params": {
    "channel": "ahp-chat:/tests-chat",
    "clientSeq": 17,
    "action": {
      "type": "chat/turnStarted",
      "turnId": "turn-8",
      "startedAt": "2026-12-27T10:00:00Z",
      "message": {
        "text": "Why is the authentication test failing?",
        "origin": { "kind": "user" }
      }
    }
  }
}
```

`dispatchAction` is a notification. The gateway matches the server's
[action echo](https://microsoft.github.io/agent-host-protocol/specification/subscriptions.html)
by `origin.clientId` and `origin.clientSeq`. An echo with `rejectionReason`
rejects the submission. An accepted echo confirms that the turn started.
If the echo is lost, the gateway reconciles the recorded turn without
automatically dispatching it again.

During `turn-8`, the host reports tool activity, creates a response part
with `chat/responsePart`, and appends text with `chat/delta`. The gateway
can render “The fixture” while the agent works. The terminal action is
`chat/turnComplete`, `chat/error`, or `chat/turnCancelled`. The host
posts the final reply to the gateway with its chat, turn, and response
part identifiers so the adapter can finish the same message after a disconnect.

## Event ingress

Each `POST /api/agent/events` carries a JSON payload with a schema version,
an event ID unique within the agent, an event type, and the AHP session URI.
Events that open interactive bindings must include the target `chat` URI.
Chat, turn, response part, and tool call identifiers refer to AHP resources.
The gateway validates the payload and derives the agent ID from the
authenticated registration.
Reject attempts to override that identity or supply a delivery destination.

Save session creation, turn boundaries, final replies, alerts, and request
changes in the agent's persistent outbox. Partial text and transient tool
progress stay on AHP. Submit events in order per agent. Retries reuse
the exact body and event ID with a fresh signature. An AHP reconnect
never clears the outbox.

For the first accepted event below, the gateway returns this HTTPS response
body only after [committing the event](routing.md#delivery-guarantees).

```json
{
  "agentId": "infrastructure",
  "eventId": "evt-101",
  "status": "stored"
}
```

| Outcome                                                            | Agent behavior                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Success with matching agent, event, and `stored` status            | Remove only this outbox entry. The gateway now owns routing and delivery.                        |
| Timeout, lost or invalid receipt, rate limit, or temporary failure | Retain the entry and retry with capped exponential backoff and jitter, respecting `Retry-After`. |
| Invalid payload or conflicting event ID                            | Isolate the rejected entry durably, alert the operator, and continue with later events.          |
| Rejected credentials or disabled registration                      | Pause submissions and retain the outbox until access is restored.                                |

The gateway enforces uniqueness on `(agentId, eventId)`. An identical retry
returns the original receipt even after routing completes. A different
body under the same key returns a conflict and leaves the saved event intact.
If the gateway cannot commit, including at its [storage limit](components.md#capacity-and-backpressure),
return a retryable failure without a receipt. The host can resume sending
from its outbox after a restart without waiting for AHP.

## An agent contacts a person

A monitoring trigger starts session `incident-7` before the user has
opened it. The infrastructure agent uses a [human interaction tool](#human-interaction-tools)
to request attention. The driver associates the call with `incident-7`
and `incident-chat`. The host posts the following alert over HTTPS.

```json
{
  "version": 1,
  "eventId": "evt-101",
  "type": "attention.requested",
  "session": "ahp-session:/incident-7",
  "chat": "ahp-chat:/incident-chat",
  "title": "Payment service memory usage",
  "message": "Memory usage grew from 400 MB to 1.8 GB in two hours."
}
```

When the runtime requests permission to collect a diagnostic snapshot,
the host posts a separate event under the same registered identity.
It points to the AHP tool call that needs a decision.

```json
{
  "version": 1,
  "eventId": "evt-102",
  "type": "permission.requested",
  "session": "ahp-session:/incident-7",
  "chat": "ahp-chat:/incident-chat",
  "turnId": "turn-3",
  "toolCallId": "tc-5",
  "message": "Collect a diagnostic snapshot of the payment service?"
}
```

The gateway [routes the saved events](routing.md#routing-an-incident)
and the adapter claims a job for each authorized destination. The gateway
exposes the request as `req-5` and checks the matching confirmation in
[`SessionState.inputNeeded`](https://microsoft.github.io/agent-host-protocol/specification/session-channel.html#aggregated-input-requests)
before showing buttons. Render the action and available choices from
the current AHP confirmation. An event alone cannot authorize a decision.

When the user chooses **Allow**, the gateway
dispatches the standard AHP action to the owning chat.

```json
{
  "jsonrpc": "2.0",
  "method": "dispatchAction",
  "params": {
    "channel": "ahp-chat:/incident-chat",
    "clientSeq": 18,
    "action": {
      "type": "chat/toolCallConfirmed",
      "turnId": "turn-3",
      "toolCallId": "tc-5",
      "approved": true,
      "confirmed": "user-action"
    }
  }
}
```

The host applies the [single approval rule](#tool-approvals) in addition
to [AHP action validation](https://microsoft.github.io/agent-host-protocol/specification/chat-channel.html).
Once the request resolves, the host removes it from `inputNeeded` and
posts `permission.resolved` to the gateway with the outcome and the same
chat, turn, and tool call identifiers. The gateway queues an update for every
destination showing `req-5`.
