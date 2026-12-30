# Spec Delta

## MODIFIED Requirements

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
