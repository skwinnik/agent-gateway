# system/runtime-debug-api Specification

## Purpose

Give management clients a live view of one conversation's runtime traffic while keeping diagnostic content out of history and recovery.

## Requirements

### Requirement: Subscribe to one conversation

Gateway SHALL publish `GET /api/v1/conversations/{conversationId}/debug` under `system/gateway-management-api` as a read-only, uncached SSE stream. It MUST accept no body or query parameters. Opening, closing or retrying a subscription MUST NOT launch a runtime, access a provider, dispatch work, change conversation state or resolve a pending decision.

#### Scenario: Attach before sending

- **WHEN** a client subscribes to an eligible Web or Telegram conversation with no active turn
- **THEN** the management listener responds with HTTP 200, `text/event-stream` and `Cache-Control: no-store`
- **AND** a `status` event identifies the conversation and reports connecting until the bound daemon confirms observation, then live
- **AND** a client that sends a Web message after live can observe its dispatch and initial session setup

#### Scenario: Validate the request

- **WHEN** a client sends a malformed conversation ID, body or query option
- **THEN** the API returns 400 `invalid_request` without creating a subscription
- **AND** an unknown valid ID returns 404 `conversation_not_found` and a disallowed Host or Origin returns 403 `forbidden`

#### Scenario: Cannot observe a runtime

- **WHEN** the conversation exists but its binding is permanently closed, the daemon is offline or the negotiated protocol lacks Debug
- **THEN** the stream reports an unavailable status distinguishing these causes and ends without disclosing configuration or contacting a different host
- **AND** all existing chat operations retain their original availability

#### Scenario: Discover the contract

- **WHEN** a client opens OpenAPI or the interactive reference
- **THEN** it finds the subscription path, validation errors, event types, schemas, availability reasons and sanitized examples
- **AND** the daemon listener exposes no HTTP subscription

### Requirement: Distinguish configuration from observed traffic

A live stream SHALL provide `context` events with the sampled agent and original conversation instructions, including mode and absence, at attachment and each observed dispatch. It MUST keep configuration distinct from `exchange` events reporting actual Gateway dispatch, controls, outcomes, ACP traffic under `system/acp-sessions` and built-in calls under `system/pi-runtime`.

#### Scenario: Compare a chat after editing its agent

- **WHEN** a chat created with Append receives a turn after its agent changes to Replace
- **THEN** the context distinguishes the two text and mode pairs and identifies the sampling time
- **AND** the observed start carries the original instructions and actual input, including Telegram attribution when applicable
- **AND** an admission check or duplicate submission produces no synthetic dispatch event

#### Scenario: Associate concurrent and subsequent work

- **WHEN** two chats share an agent and one receives a follow-up from its queue
- **THEN** each exchange identifies its conversation, turn, direction, time, operation, sanitized JSON and applicable request or call identity
- **AND** each viewer sees only its selected conversation, with separate turn identities for the first and queued messages
- **AND** dispatch, acceptance, partial output and final stop, failure or unknown outcome remain distinguishable

### Requirement: Deliver only live evidence

The stream SHALL order observations per subscription, indicate gaps and keep memory bounded. Clients joining after dispatch MUST receive the current context and active turn identity when available, with only subsequent observations. No diagnostic history, resume cursor or replay SHALL be available.

#### Scenario: Attach during a response

- **WHEN** a second viewer subscribes after the first provider response chunk
- **THEN** the second viewer sees that the turn was already active and receives only future observations, with no partial reconstruction of a preceding event
- **AND** closing the first viewer leaves the second active

#### Scenario: Lose part of a stream

- **WHEN** a bounded queue overflows or an observation cannot be completed
- **THEN** the observer receives a `gap` or explicit incomplete marker if the stream remains writable, otherwise the stream closes
- **AND** reconnecting, including with a previous event ID, starts fresh without resubmitting work or recovering trace data

### Requirement: Contain sensitive content

Only explicit Debug subscribers SHALL receive diagnostic content. Projections MUST exclude credentials, header values, launch secrets, private reasoning, raw errors, stderr and opaque metadata. Unsafe, omitted or truncated content MUST be identified. Debug MUST NOT add data to persistent storage, application logs, standard chat or daemon events, ordinary API responses, Telegram deliveries or browser caches.

#### Scenario: Upstream data contains credentials

- **WHEN** a provider echoes a configured key or header value across chunks, or a program includes launch secrets in a tool payload or error
- **THEN** diagnostic events and summaries disclose none of those values, including after concatenation
- **AND** safe operation identifiers, status and omission information remain available

#### Scenario: Finish watching

- **WHEN** the final subscriber leaves or the registration is invalidated
- **THEN** observation ends and transient diagnostic buffers are released
- **AND** normal conversation and session persistence continue unchanged and reopening Debug cannot retrieve the earlier trace
