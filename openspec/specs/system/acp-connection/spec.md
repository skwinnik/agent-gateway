# system/acp-connection Specification

## Purpose

Verify a selected program's ACP v1 handshake on its host without opening a session or taking over provider authentication.

## Requirements

### Requirement: Launch only the selected definition on demand

The daemon SHALL start a dedicated child for an explicit runtime check, including a confirmed add or replacement, using the account's execution context and the selected command, literal arguments and environment. It MUST use separate stdin and stdout pipes for ACP and keep stderr out of the protocol. Enrollment, startup, registration, reconnection and listing MUST NOT trigger checks.

#### Scenario: Check an executable with spaces in its path

- **WHEN** a program path contains spaces and an argument contains shell metacharacters
- **THEN** the program receives that argument intact without shell evaluation and communicates over its own pipes even with the daemon's stdin closed
- **AND** diagnostic output on stderr cannot corrupt a valid handshake

#### Scenario: Requested program unavailable

- **WHEN** the selected executable no longer exists or cannot be started
- **THEN** the daemon reports a launch failure for that runtime ID without substituting another program

### Requirement: Negotiate ACP v1 over stdio

The first ACP request SHALL be `initialize` with integer `protocolVersion: 1`, client name and version, and only supported client capabilities. Messages MUST use UTF-8 newline-delimited JSON-RPC 2.0. Success MUST require a valid correlated v1 response. The result SHALL report the negotiated version, available ACP program identity and a safe summary of advertised capabilities. ACP metadata MUST leave the selected runtime ID unchanged.

#### Scenario: Minimal compatible agent

- **WHEN** an ACP program returns a valid v1 result with no optional agent information and no optional capabilities
- **THEN** the check succeeds, preserves the configured runtime ID and makes no assumptions about omitted capabilities

#### Scenario: Two runtimes launch one ACP program

- **WHEN** checks of `work` and `personal` return identical `agentInfo` and `agentCapabilities`
- **THEN** each result uses its own `runtimeId` and reports the program information separately

#### Scenario: Reject an incompatible or invalid response

- **WHEN** the ACP program selects another version, emits malformed protocol data or fails to supply a matching valid response
- **THEN** the check reports an incompatible version, protocol failure or timeout as applicable and never reports compatibility

### Requirement: Stop at initialization

The client MUST issue no session, prompt, permission, filesystem, terminal, tool or authentication operations. It MUST NOT inspect provider credential stores, use advertised login methods, request authentication status or handle sign-in. If the agent returns an authentication-required error the daemon SHALL report it without retrying.

#### Scenario: Agent advertises optional features

- **WHEN** initialization advertises authentication methods, authentication status and session capabilities
- **THEN** the client finishes the check without sending another ACP method or opening a browser

#### Scenario: Credentials unavailable in a container

- **WHEN** the agent returns ACP error `-32000` during initialization
- **THEN** the operator sees `auth_required` and guidance to configure the agent in the execution environment
- **AND** daemon enrollment and authentication to the gateway remain unchanged

### Requirement: Bound checks and release processes

Each check SHALL have a finite deadline and bounded output. The daemon MUST close pipes and reap the child and any launched helpers on success, failure, cancellation, timeout or shutdown. Failure of one program MUST leave other checks and the gateway connection usable.

#### Scenario: Unresponsive agent

- **WHEN** an agent never responds and ignores stdin closure
- **THEN** the daemon ends the check with a timeout, terminates the process and releases its resources within a bounded grace period

#### Scenario: Stop during a check

- **WHEN** the daemon receives a shutdown signal or the operator cancels an active local check
- **THEN** the running check is cleaned up and no pending configuration change is committed

### Requirement: Report system prompt modes from initialization

A successful explicit check on a capable daemon SHALL report `instructionModes` from `agentCapabilities.sessionCapabilities.systemPrompt`. A present non-null capability MUST include `append`, with `replace` only when `mode.override` is also present and non-null. Missing or null system prompt support MUST yield an empty array. A failed check MUST NOT imply an empty array.

#### Scenario: Check both supported shapes

- **WHEN** a program advertises `systemPrompt: {}` and another advertises `systemPrompt: {mode: {override: {}}}`
- **THEN** the former reports only Append and the latter reports Append and Replace
- **AND** neither check creates a session, attempts authentication or sends content to a provider

#### Scenario: Distinguish absence from an inconclusive check

- **WHEN** one valid ACP v1 result omits the capability and a second program times out
- **THEN** the former reports success with no supported modes and the latter reports timeout with unknown support
- **AND** neither result substitutes for live negotiation
