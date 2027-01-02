# Spec Delta

## MODIFIED Requirements

### Requirement: Negotiate live execution on a registered connection

For registration, an assistant-capable daemon SHALL offer `agent-gateway.v1.sessions.assistants` followed by `agent-gateway.v1.sessions.steering`, `agent-gateway.v1.sessions`, `agent-gateway.v1.runtimes` and `agent-gateway.v1` in preference order. A capable gateway MUST select the highest common option. All session variants include runtime management and require current authenticated, acknowledged registration for execution. Enrollment MUST retain the base protocol.

#### Scenario: Both peers support live sessions

- **WHEN** a new daemon registers with a new gateway
- **THEN** the negotiated sessions variant permits turn commands, streamed events, acknowledgements, decisions and cancellation alongside all existing runtime operations
- **AND** a long turn or a pending decision leaves heartbeats and unrelated runtime calls responsive

#### Scenario: Mixed versions

- **WHEN** either peer supports runtime management but lacks all session variants
- **THEN** registration, heartbeats, reconnects and runtime operations work over the runtime extension
- **AND** the gateway sends no execution commands on that connection and reports `unsupported_daemon` for live submissions

#### Scenario: Unregistered or obsolete connection

- **WHEN** an execution command arrives before registration acknowledgement or an event arrives from a superseded socket
- **THEN** the receiver performs no launch, approval, transcript mutation or disclosure in response

#### Scenario: Only one peer understands steering

- **WHEN** a gateway or daemon supports only the original sessions extension and its peer supports steering
- **THEN** they negotiate `agent-gateway.v1.sessions` and retain the original frames, text turns, decisions, recovery and cancellation
- **AND** eligible follow-ups use Queue without a steering frame or a new enrollment

#### Scenario: An older peer supports steering

- **WHEN** only one peer supports assistants and both support steering
- **THEN** the peers negotiate the steering variant and retain its original runtime and session frames
- **AND** external Host path turns without Gateway instructions remain usable

#### Scenario: Negotiate model listing

- **WHEN** a daemon supporting model listing without Debug registers
- **THEN** it prepends `agent-gateway.v1.sessions.assistants.models` to the full registration offer above
- **AND** a supporting Gateway selects it and retains all existing assistants behavior

#### Scenario: Fall back to the original assistants variant

- **WHEN** both peers support assistants but only one supports model listing or a proxy filters all model-listing variants
- **THEN** the connection uses `agent-gateway.v1.sessions.assistants` with its existing frames and supports Pi turns with a configured model ID
- **AND** Gateway sends no model lookup or credentials for listing on that connection

#### Scenario: Negotiate Debug without losing model listing

- **WHEN** a daemon supports Debug
- **THEN** it offers `agent-gateway.v1.sessions.assistants.models.debug` before `agent-gateway.v1.sessions.assistants.models` and the previous offer in its existing order
- **AND** a supporting Gateway selects Debug and retains all model listing, assistants, steering, session and runtime operations

#### Scenario: Fall back across a version boundary

- **WHEN** Debug is unavailable or filtered but both peers support the model listing variant
- **THEN** the connection uses `agent-gateway.v1.sessions.assistants.models` with its existing frames and supports model lookup and ordinary turns
- **AND** neither peer sends diagnostic messages on that registration

### Requirement: Scope steering to a live turn and its session

Only peers using `agent-gateway.v1.sessions.steering` or any assistants variant SHALL exchange steering capability and `sessions.steer` requests. Each request MUST carry a unique input ID, bounded text and the exact execution owner and session. The daemon MUST reject unrelated, obsolete or repeated input without injecting it again. A transport receipt MUST NOT imply the agent accepted the input.

#### Scenario: Deliver a correction

- **WHEN** the current gateway requests steering for an eligible live prompt
- **THEN** the daemon correlates the result with the original input and turn and reports the outcome from `system/acp-sessions`
- **AND** ordinary progress, permissions and cancellation remain available without exposing Telegram credentials to the host

#### Scenario: Receive a stale or duplicate request

- **WHEN** the daemon sees a reused input ID, a changed daemon generation, process, conversation, environment, session or turn, or an expired request
- **THEN** no second injection or new prompt occurs and work cannot move to another owner

### Requirement: Send the original workspace choice

All assistants variants SHALL carry the conversation's `workspace` from `system/gateway-agent-api` in `sessions.start` for both Pi and external runtimes. Only the daemon resolves `scratch` to an absolute directory. Earlier session variants MUST retain their absolute path contract. Gateway MUST reject unsupported Scratch turns with `unsupported_daemon` before admission.

#### Scenario: Dispatch a Scratch turn

- **WHEN** a Web or Telegram conversation uses Scratch on a compatible connection
- **THEN** the start carries `scratch` without a generated path or working directory override
- **AND** the daemon resolves the workspace under `system/acp-sessions` independently of provider settings

#### Scenario: Reconnect through an absolute-path-only peer

- **WHEN** the current registration lacks Scratch support
- **THEN** a Scratch submission saves no user message, sends no turn or credentials and preserves the binding for a later upgrade
- **AND** an otherwise supported Host path turn still uses the original absolute path

### Requirement: Negotiate assistant data before dispatch

Only assistants variants SHALL exchange extended runtime summaries, instruction snapshots and provider data. All MUST retain all steering and session guarantees. Each start MUST use the original chat's instruction settings. When a turn requires assistants support and the peer lacks it, Gateway MUST report `unsupported_daemon` before admission without changing chat access or silently dropping settings.

#### Scenario: A proxy permits only older protocols

- **WHEN** a registered peer lacks any assistants support and a Web or Telegram turn needs Pi or Gateway instructions
- **THEN** Gateway sends no turn, credentials or unsupported fields and leaves established bindings intact
- **AND** restoring a compatible variant permits subsequent turns without re-enrollment

### Requirement: List provider models on the selected daemon

Only `agent-gateway.v1.sessions.assistants.models` and `agent-gateway.v1.sessions.assistants.models.debug` SHALL permit the `providers.models` management request on a current acknowledged registration. Gateway MUST send only the selected endpoint, auth settings, required key and additional headers. The daemon MUST use them in memory for one `GET` to the base URL with `/models` appended. It MUST NOT follow redirects, launch a program, check a runtime, access a workspace or start a session.

#### Scenario: Query an endpoint reachable only from the daemon

- **WHEN** Gateway requests models for a provider at `http://localhost:9000/v1/`
- **THEN** the selected daemon requests `http://localhost:9000/v1/models` with the same literal authentication and additional headers as `system/pi-runtime`, including no generated credential for no-key auth
- **AND** no prompt, chat instructions, model ID or host credentials are sent

#### Scenario: Return only usable identifiers

- **WHEN** the endpoint returns a JSON `data` array of model records
- **THEN** the daemon returns only distinct `data[].id` strings valid for `modelSelection.model` in first-seen order, preserving spelling and case
- **AND** it ignores unrelated fields and invalid entries and treats an empty array as a successful empty result

#### Scenario: Contain a failed or unsafe response

- **WHEN** the endpoint redirects, returns an error, echoes a credential in an ID, omits the `data` array or exceeds time or size limits
- **THEN** the daemon returns a safe failure under `system/model-provider-api` without forwarding raw output or retrying with other credentials
- **AND** secrets stay out of responses, diagnostics, persistent state and replay buffers

#### Scenario: Replace a connection during model listing

- **WHEN** a connection closes or is replaced before the lookup completes
- **THEN** the outstanding management request ends, any late reply is ignored and the replacement receives no replay
- **AND** the next explicit lookup uses current credentials and a new request ID

## ADDED Requirements

### Requirement: Attach transient observers to a registered conversation

Only the negotiated Debug variant SHALL carry observation controls and events for `system/runtime-debug-api`. Each subscription MUST be bound to the current authenticated registration, daemon generation and instance, conversation and environment revision. Each turn observation MUST also identify its execution owner and the live subscription. A stale or mismatched observer MUST receive no data.

#### Scenario: Observe setup before a session ID exists

- **WHEN** the current registration accepts a subscription for a chat before its first turn
- **THEN** the daemon confirms readiness without launching a program and scopes future setup observations to the matching execution owner
- **AND** a second chat using the same program, workspace or opaque session ID cannot contribute observations

#### Scenario: Retire a subscription

- **WHEN** the last viewer detaches, the lease expires, the binding is retired or the registration is lost or replaced
- **THEN** the old observation scope ends and delayed events cannot enter a new subscription
- **AND** a replacement registration requires a new subscription before emitting diagnostics

### Requirement: Isolate debug traffic from execution

Debug delivery SHALL be bounded and independent of durable progress, its sequence, acknowledgements, replay and deadlines. The peers MUST discard excess diagnostic data or disconnect the affected observer without blocking or cancelling the turn. No diagnostic observation SHALL be retained for later recovery.

#### Scenario: Large events and a slow consumer

- **WHEN** a diagnostic payload exceeds a single frame or an observer falls behind
- **THEN** the observer receives a complete bounded event, an explicit loss indication or an ended subscription
- **AND** the registration, heartbeat, prompt, decisions and cancellation remain usable without consuming the turn's recovery allowance

#### Scenario: Resume after transport loss

- **WHEN** a registered peer reconnects during an active turn
- **THEN** normal reconciliation recovers missing committed progress with its original sequence
- **AND** no debug data appears in replay and reattaching cannot repeat the prompt or provider call
