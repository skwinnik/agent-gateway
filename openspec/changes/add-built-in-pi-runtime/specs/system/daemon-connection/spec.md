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

### Requirement: Scope steering to a live turn and its session

Only peers using `agent-gateway.v1.sessions.steering` or `agent-gateway.v1.sessions.assistants` SHALL exchange steering capability and `sessions.steer` requests. Each request MUST carry a unique input ID, bounded text and the exact execution owner and session. The daemon MUST reject unrelated, obsolete or repeated input without injecting it again. A transport receipt MUST NOT imply the agent accepted the input.

#### Scenario: Deliver a correction

- **WHEN** the current gateway requests steering for an eligible live prompt
- **THEN** the daemon correlates the result with the original input and turn and reports the outcome from `system/acp-sessions`
- **AND** ordinary progress, permissions and cancellation remain available without exposing Telegram credentials to the host

#### Scenario: Receive a stale or duplicate request

- **WHEN** the daemon sees a reused input ID, a changed daemon generation, process, conversation, environment, session or turn, or an expired request
- **THEN** no second injection or new prompt occurs and work cannot move to another owner

## ADDED Requirements

### Requirement: Send the original workspace choice

The assistants variant SHALL carry the conversation's `workspace` from `system/gateway-agent-api` in `sessions.start` for both Pi and external runtimes. Only the daemon resolves `scratch` to an absolute directory. Earlier session variants MUST retain their absolute path contract. Gateway MUST reject unsupported Scratch turns with `unsupported_daemon` before admission.

#### Scenario: Dispatch a Scratch turn

- **WHEN** a Web or Telegram conversation uses Scratch on a compatible connection
- **THEN** the start carries `scratch` without a generated path or working directory override
- **AND** the daemon resolves the workspace under `system/acp-sessions` independently of provider settings

#### Scenario: Reconnect through an absolute-path-only peer

- **WHEN** the current registration lacks Scratch support
- **THEN** a Scratch submission saves no user message, sends no turn or credentials and preserves the binding for a later upgrade
- **AND** an otherwise supported Host path turn still uses the original absolute path

### Requirement: Negotiate assistant data before dispatch

Only the assistants variant SHALL exchange extended runtime summaries, instruction snapshots and provider data. It MUST retain all steering and session guarantees. Each start MUST use the original chat's instruction settings. When a turn requires the extension and the peer lacks it, Gateway MUST report `unsupported_daemon` before admission without changing chat access or silently dropping settings.

#### Scenario: A proxy permits only older protocols

- **WHEN** a registered peer lacks the assistants variant and a Web or Telegram turn needs Pi or Gateway instructions
- **THEN** Gateway sends no turn, credentials or unsupported fields and leaves established bindings intact
- **AND** restoring the variant permits subsequent turns without re-enrollment

### Requirement: Limit provider material to the selected built-in launch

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
