# system/daemon-connection Specification

## Purpose

Define how the gateway establishes a daemon's identity and tracks its live connection across installation, disconnection and key replacement.

## Requirements

### Requirement: Establish a versioned outbound connection

Enrollment and daemon registration connections in both launch modes MUST use outbound WSS with TLS certificate and hostname verification. Both peers SHALL agree on a supported protocol version before exchanging credentials. The host MUST require no public listener.

#### Scenario: An incompatible peer answers

- **WHEN** TLS verification fails or the peer does not negotiate a supported version
- **THEN** the client fails the connection without transmitting a setup token or daemon key

#### Scenario: Endpoint redirects

- **WHEN** the endpoint responds with an HTTP redirect
- **THEN** the client reports the redirect without following it or forwarding credentials

### Requirement: Support host-supplied handshake headers

The host SHALL apply its custom HTTP headers to every opening handshake in either mode, including enrollment and reconnect. The gateway MUST require no proxy header configuration. Clients MUST keep header values out of application messages and reserve the WebSocket framing and routing headers.

#### Scenario: Proxy requires two credentials

- **WHEN** the operator supplies `Authorization` and a second custom header whose value contains a colon
- **THEN** each handshake carries both values intact
- **AND** the daemon authenticates separately inside the established connection

#### Scenario: Invalid header input

- **WHEN** a header is malformed, contains a line break, duplicates a name ignoring case or overrides `Host`, `Connection`, `Upgrade` or `Sec-WebSocket-*`
- **THEN** the invoking command fails before sending any request and identifies the problem without printing the value

#### Scenario: Proxy rejects access

- **WHEN** the HTTP upgrade returns 401 or 403
- **THEN** the CLI reports a handshake rejection separately from a gateway credential failure and no enrollment occurs

### Requirement: Bind a single-use token to a daemon

The gateway SHALL accept a setup token only for enrollment of its assigned record before expiry. A successful exchange MUST consume the token and issue a new revocable daemon key and the authoritative daemon ID as one operation. The gateway MUST keep cleartext credentials out of persistent storage and logs.

#### Scenario: Concurrent redemption

- **WHEN** two clients present the same valid token concurrently
- **THEN** exactly one exchange succeeds and only that client receives the new key
- **AND** subsequent use of the token fails even after a gateway restart

#### Scenario: Unusable token

- **WHEN** a client presents an unknown, expired, superseded or consumed token
- **THEN** enrollment fails without creating a daemon, disclosing a key or changing a valid binding

#### Scenario: Replacement targets the wrong identity

- **WHEN** either command presents its saved daemon ID with a token for another record
- **THEN** the gateway rejects the exchange without consuming the token or replacing either key

### Requirement: Invalidate obsolete credentials and connections

The gateway MUST invalidate the former key and end access through connections using it when a replacement exchange commits. Explicit revocation MUST invalidate both the current key and outstanding setup tokens for the record.

#### Scenario: Old connection survives until rotation

- **WHEN** a replacement token is redeemed while the previous installation is connected
- **THEN** the gateway closes the previous connection and rejects the old key on future attempts
- **AND** the replacement can authenticate under the same ID

#### Scenario: Revocation with an outstanding token

- **WHEN** the operator revokes access after a setup token was issued
- **THEN** that token cannot enroll a host and the former key cannot authorize existing or new connections

### Requirement: Authenticate before registration

The daemon SHALL authenticate with its permanent key on each runtime connection and register only for the identity bound to that key. The gateway MUST base online status on a live, acknowledged registration. Neither enrollment nor authentication alone constitutes registration.

#### Scenario: Valid runtime connection

- **WHEN** the gateway accepts the key and the authenticated daemon registers
- **THEN** the gateway acknowledges registration for the bound daemon ID and tracks the live connection

#### Scenario: Reuse the same key across launch modes

- **WHEN** a daemon previously enrolled through `run` connects as a service or a configured service is stopped and the daemon connects through `run`
- **THEN** the new process authenticates and registers using the saved key and daemon ID without another enrollment or key rotation
- **AND** the handshake includes the saved proxy headers for that endpoint

#### Scenario: Out-of-order or mismatched request

- **WHEN** a peer attempts to register before authentication, supplies a setup token for authentication or claims another daemon's ID
- **THEN** the gateway rejects the request without changing the registered connection

### Requirement: Recover connectivity without repeated enrollment

After transport loss, the daemon SHALL reconnect with bounded backoff using its saved credentials and register again. A definitive key rejection MUST suspend automatic authentication attempts with that key and make the need for operator action visible.

#### Scenario: Gateway temporarily unavailable

- **WHEN** an established connection drops and the gateway later becomes available
- **THEN** the running daemon reconnects and registers under the same ID without a new setup token or an interactive login

#### Scenario: Stale disconnect arrives after reconnect

- **WHEN** a delayed close event for an old connection arrives after a newer registration for the same daemon
- **THEN** the gateway retains the new connection and its online status

#### Scenario: Revoked key on startup

- **WHEN** the gateway explicitly rejects the stored key
- **THEN** the daemon reports that replacement credentials are required without repeatedly retrying that key or triggering a service restart loop

### Requirement: Negotiate runtime management independently of registration

The gateway SHALL dispatch runtime operations only on the current authenticated and acknowledged registration with negotiated runtime management support. The daemon MUST reject operations received before registration. A peer without this support MUST retain the existing enrollment, registration, heartbeat and reconnect behavior. No runtimes, valid runtime configuration or Registry access SHALL be required for registration.

#### Scenario: Both peers support runtime management

- **WHEN** a daemon enrolls using `agent-gateway.v1` and offers only `agent-gateway.v1.runtimes` and `agent-gateway.v1` on its separate registration connection
- **THEN** a capable gateway selects `agent-gateway.v1.runtimes`
- **AND** after registration acknowledgment it can send `runtimes.list`, `runtimes.discover`, `runtimes.registry`, `runtimes.add`, `runtimes.replace`, `runtimes.check` and `runtimes.remove` using the runtime fields from `system/runtime-management-api`

#### Scenario: One peer runs the previous canary

- **WHEN** the only common protocol is `agent-gateway.v1` because one peer supports the retired `agent-gateway.v1.agents` extension and the other supports the runtime extension
- **THEN** both use the base protocol and the host can register, send heartbeats and reconnect
- **AND** the new gateway reports `unsupported_daemon` for remote runtime operations on such an online host without sending any RPC or attempting an `agents.*` fallback

#### Scenario: Either peer only supports the original protocol

- **WHEN** a new daemon connects to an older gateway or a new gateway accepts an older daemon
- **THEN** the pair can still enroll, register and reconnect over `agent-gateway.v1`
- **AND** neither peer attempts unsupported runtime operations on that connection

#### Scenario: Credentials accepted before registration

- **WHEN** a runtime operation arrives before the registration acknowledgment
- **THEN** the daemon executes no command, changes no files and discloses no candidate or configuration data

### Requirement: Correlate requests within one live connection

Each management request and reply MUST be bound to the selected daemon, the live connection that carried it and a unique outstanding request ID. The gateway SHALL bound pending work and wait times, discard unmatched or stale replies and end pending requests on disconnection, replacement, revocation or shutdown without replaying them.

#### Scenario: Concurrent operations finish in reverse order

- **WHEN** two management operations are outstanding on one connection and the second completes first
- **THEN** each caller receives the matching result and WebSocket heartbeat processing continues

#### Scenario: Replacement while a check is active

- **WHEN** a new connection replaces one carrying an outstanding operation and a delayed reply arrives from the former connection
- **THEN** the previous request ends without a confirmed result, the late reply is ignored and the new registration remains usable
- **AND** no work transfers to the replacement connection

#### Scenario: Revocation during an operation

- **WHEN** the gateway invalidates the credentials for a registered daemon
- **THEN** it releases the pending requests for that connection and stops dispatching to it
- **AND** the daemon cancels unfinished remote work on loss of that connection without cancelling independent local operations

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
- **AND** a supporting Gateway selects Debug when MCP is unavailable and retains all model listing, assistants, steering, session and runtime operations

#### Scenario: Fall back across a version boundary

- **WHEN** Debug is unavailable or filtered but both peers support the model listing variant
- **THEN** the connection uses `agent-gateway.v1.sessions.assistants.models` with its existing frames and supports model lookup and ordinary turns
- **AND** neither peer sends diagnostic messages on that registration

#### Scenario: Negotiate MCP tools

- **WHEN** a daemon supports Gateway MCP tools
- **THEN** it prepends `agent-gateway.v1.sessions.assistants.models.mcp` to the full Debug offer
- **AND** a supporting Gateway selects it and retains Debug, model listing, assistants, steering, execution and runtime management

#### Scenario: Preserve model listing without MCP

- **WHEN** the highest common option is the Debug or model listing variant
- **THEN** model listing and existing turns without enabled MCP tools continue unchanged and no MCP fields or requests cross the connection

### Requirement: Bind execution traffic to its owner

Execution commands and events MUST be scoped to the authenticated daemon, its credential generation, the running daemon instance, conversation, environment and turn. The daemon SHALL accept only a configured runtime ID and bound workspace for launch, without command or environment overrides. Duplicate start commands for a turn MUST NOT cause another prompt.

#### Scenario: Duplicate or mismatched command

- **WHEN** the same turn ID arrives twice or is presented under a different binding
- **THEN** a matching duplicate returns the known state without executing again and a conflicting command is rejected

#### Scenario: Permission from a different conversation

- **WHEN** a control references a request ID belonging to another session or turn
- **THEN** the daemon rejects the control and leaves the original request unchanged

### Requirement: Recover progress after temporary transport loss

The daemon SHALL keep an active turn and bounded unacknowledged progress during a temporary WSS outage. Each turn event MUST have a monotonically increasing sequence. The gateway MUST acknowledge only contiguous durably committed events. A fresh registration by the same execution owner can reconcile a pending turn and replay only missing events. Runtime management RPCs retain their existing disconnection rules.

#### Scenario: Lost acknowledgement

- **WHEN** the gateway commits a chunk, loses the connection before acknowledging it and reconnects to the same daemon instance
- **THEN** the peers reconcile from the committed sequence and the transcript contains that chunk once
- **AND** the original prompt continues without another start command

#### Scenario: Turn completes during gateway restart

- **WHEN** the daemon finishes during the outage and reconnects within its retention window to a gateway with the original database
- **THEN** the gateway recovers missing updates and the final outcome in order, even if the original HTTP client is gone

#### Scenario: Missing sequence or exhausted recovery window

- **WHEN** an event gap cannot be filled, a buffer overflows or the disconnected turn exceeds the recovery deadline
- **THEN** the daemon stops abandoned work within a bounded interval and the gateway preserves all committed progress
- **AND** a possibly dispatched prompt without a confirmed result becomes `outcome_unknown` and is never resubmitted

### Requirement: Reject stale work and decisions

The gateway MUST reject reconciliation by a replacement daemon instance or credential generation. Both peers SHALL prevent expired, cancelled or superseded decisions from granting permission. Loss of authorization MUST end execution access immediately at the gateway. The daemon MUST stop affected work on explicit invalidation, definitive key rejection or expiry of its bounded disconnected lifetime.

#### Scenario: Host credentials are replaced during a turn

- **WHEN** a new installation authenticates for the same daemon ID with a replacement key
- **THEN** the old socket cannot publish progress and the replacement receives no outstanding prompt, buffered data or decision from that turn
- **AND** any unconfirmed execution is reported as unknown

#### Scenario: Permission is pending during a disconnect

- **WHEN** the daemon loses communication while waiting for a choice
- **THEN** no default approval is inferred and an expired request cannot be approved after reconnect
- **AND** a decision with uncertain delivery is never resent automatically

### Requirement: Scope steering to a live turn and its session

Only peers using `agent-gateway.v1.sessions.steering` or any assistants variant SHALL exchange steering capability and `sessions.steer` requests. Each request MUST carry a unique input ID, bounded text and the exact execution owner and session. The daemon MUST reject unrelated, obsolete or repeated input without injecting it again. A transport receipt MUST NOT imply the agent accepted the input.

#### Scenario: Deliver a correction

- **WHEN** the current gateway requests steering for an eligible live prompt
- **THEN** the daemon correlates the result with the original input and turn and reports the outcome from `system/acp-sessions`
- **AND** ordinary progress, permissions and cancellation remain available without exposing Telegram credentials to the host

#### Scenario: Receive a stale or duplicate request

- **WHEN** the daemon sees a reused input ID, a changed daemon generation, process, conversation, environment, session or turn, or an expired request
- **THEN** no second injection or new prompt occurs and work cannot move to another owner

### Requirement: Reconcile steering outcomes with ordered progress

The daemon SHALL report steering outcomes through the existing bounded, sequenced recovery contract. The gateway MUST accept each result once from the original owner. Neither peer may resubmit an unconfirmed correction after connection loss. If a definitive outcome cannot be recovered, the gateway MUST mark the input uncertain.

#### Scenario: Lose the acknowledgement

- **WHEN** a successful injection is followed by a connection loss before the result is acknowledged
- **THEN** the original owner can replay the outcome on reconciliation without another injection
- **AND** on recovery expiry the gateway retains confirmed data and never converts a possibly applied correction into queued work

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

Only current, acknowledged registrations using the model listing, Debug or MCP variant SHALL permit `providers.models`. Gateway MUST send only the selected endpoint, auth settings, required key and additional headers. The daemon MUST use them in memory for one `GET` to the base URL with `/models` appended. It MUST NOT follow redirects, launch a program, check a runtime, access a workspace or start a session.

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

### Requirement: Limit turn credentials to the selected built-in launch

Gateway SHALL send only the selected Pi model, endpoint, auth settings, selected key when required and provider headers to the bound registered host over WSS for that turn. The daemon MUST verify the owner and built-in identity before providing this material to Pi. External programs, checks, replay buffers, event streams, errors and logs MUST receive no provider secrets.

#### Scenario: An external program claims the same name

- **WHEN** a custom program identifies itself as Pi or a start targets an external ID with provider data
- **THEN** the program receives no provider configuration and a mismatched start is rejected before launch

#### Scenario: Refresh a credential between turns

- **WHEN** an idle chat continues after an operator changes its selected key or provider headers
- **THEN** the next turn uses current settings while retaining the chat's original instructions and recoverable session
- **AND** a failure to obtain current settings prevents the request without falling back to an old credential

#### Scenario: Reconcile a turn after disconnection

- **WHEN** the same execution owner reconciles missing progress for a dispatched Pi turn
- **THEN** no replayed progress contains credentials and reconciliation neither repeats the start nor invokes the provider again

### Requirement: Attach transient observers to a registered conversation

Only the Debug and MCP variants SHALL carry observation controls and events for `system/runtime-debug-api`. Each subscription MUST be bound to the current authenticated registration, daemon generation and instance, conversation and environment revision. Each turn observation MUST also identify its execution owner and the live subscription. A stale or mismatched observer MUST receive no data.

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

### Requirement: Admit tool use only on compatible registrations

Only a current acknowledged MCP registration SHALL carry MCP catalogs, requests and results. Gateway MUST require this capability before admitting or dispatching a Web or Telegram turn with enabled MCP tools, including queued and fresh-context work. Other turns MUST retain their existing compatibility rules.

#### Scenario: Connect an older daemon

- **WHEN** the selected peer lacks the extension and the agent has an Ask or Allow tool
- **THEN** a new live submission fails before admission with `unsupported_daemon`, without saving a message, starting a prompt or sending credentials
- **AND** an all-disabled assignment does not require the extension and reconnecting a capable daemon requires no new enrollment

### Requirement: Exchange MCP traffic independently of replayable progress

Tool messages SHALL be correlated by request ID and bound to the current authenticated registration, daemon generation, instance, conversation, environment and turn. Invocation MUST also match the active session binding under `system/mcp-tool-execution`. Peers MUST bound work and frame size and keep calls, raw arguments and results out of turn replay buffers.

#### Scenario: Interleave independent operations

- **WHEN** several calls complete in reverse order while one awaits review
- **THEN** each result reaches only the original caller and heartbeat, cancellation, progress and unrelated management traffic remain responsive

#### Scenario: Lose the owning connection

- **WHEN** a registration is replaced or lost while a call is pending
- **THEN** the outstanding exchange ends, stale replies are discarded and the successor cannot replay the invocation or inherit its approval
- **AND** normal reconciliation of committed progress remains available to the original owner
