# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Negotiate agent management independently of registration`
- TO: `### Requirement: Negotiate runtime management independently of registration`

## MODIFIED Requirements

### Requirement: Establish a versioned outbound connection

Enrollment and daemon registration connections in both launch modes MUST use outbound WSS with TLS certificate and hostname verification. Both peers SHALL agree on a supported protocol version before exchanging credentials. The host MUST require no public listener.

#### Scenario: An incompatible peer answers

- **WHEN** TLS verification fails or the peer does not negotiate a supported version
- **THEN** the client fails the connection without transmitting a setup token or daemon key

#### Scenario: Endpoint redirects

- **WHEN** the endpoint responds with an HTTP redirect
- **THEN** the client reports the redirect without following it or forwarding credentials

### Requirement: Negotiate runtime management independently of registration

The gateway SHALL dispatch runtime operations only on the current authenticated and acknowledged registration with negotiated runtime management support. The daemon MUST reject operations received before registration. A peer without this support MUST retain the existing enrollment, registration, heartbeat and reconnect behavior. No runtimes, valid runtime configuration or Registry access SHALL be required for registration.

#### Scenario: Both peers support runtime management

- **WHEN** a daemon enrolls using `agent-gateway.v1` and offers `agent-gateway.v1.runtimes` and `agent-gateway.v1` on its separate registration connection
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
