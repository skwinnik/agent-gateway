# Spec Delta

## MODIFIED Requirements

### Requirement: Show availability of the registered daemon

The gateway SHALL distinguish pending, online and offline daemons using the registration defined by `system/daemon-connection`. Availability describes the connection to the daemon independently of runtime readiness.

#### Scenario: Enrollment before registration

- **WHEN** a new host has exchanged its setup token but has never registered
- **THEN** the record remains pending

#### Scenario: First registration without agents

- **WHEN** the daemon registers in either mode with no gateway agents bound to it and no configured runtimes or workspaces on the host
- **THEN** the operator sees the daemon online

#### Scenario: Move a foreground daemon to a service

- **WHEN** the operator stops a registered foreground daemon and later starts it as a service
- **THEN** the same record goes offline on disconnect and returns online when the service registers
- **AND** the operator keeps the same ID and any gateway agent bindings without requesting another command from the gateway

#### Scenario: Previously connected host goes away

- **WHEN** the gateway loses the registered connection or restarts without a current connection
- **THEN** it shows the previously registered daemon offline until it registers again

### Requirement: Restore access to an existing daemon

The gateway SHALL let an operator obtain a fresh `run` or `setup` command for an existing record while retaining its ID, name and any gateway agent bindings. A binding identifies the daemon and its local runtime for a logical assistant (Agent).

#### Scenario: Replace a lost command

- **WHEN** an operator requests a replacement command for a pending daemon
- **THEN** the new command targets the same record and supersedes the earlier unredeemed command

#### Scenario: Reconnect an installed host

- **WHEN** an operator requests a replacement command for an enrolled daemon
- **THEN** the existing daemon can continue operating until the replacement token is exchanged
- **AND** after the replacement registers, the same record and bindings refer to the new connection

#### Scenario: Withdraw access

- **WHEN** the operator revokes the daemon's credentials
- **THEN** the host loses access and the record remains available for a future replacement command
