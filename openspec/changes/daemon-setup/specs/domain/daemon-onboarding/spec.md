# Spec Delta

## Purpose

Let an operator connect a host to a named daemon, see whether it is reachable and restore access without losing its identity.

## ADDED Requirements

### Requirement: Provision a named daemon

The gateway SHALL let an authorized operator create a persistent daemon record before the host connects and obtain a single command for the setup interface in `system/daemon-service`.

#### Scenario: Operator prepares a new host

- **WHEN** an operator creates a daemon named "Build Mac"
- **THEN** the gateway assigns a stable ID and shows the name and a pending state
- **AND** it provides a copyable command with the public WSS URL and a setup token for this record
- **AND** the command contains neither a permanent key nor proxy headers

#### Scenario: Operator returns to the record

- **WHEN** the operator reads the record after the gateway restarts
- **THEN** the same ID and name are available
- **AND** the gateway does not reveal the previously issued token or a daemon key

### Requirement: Show availability of the registered daemon

The gateway SHALL distinguish pending, online and offline daemons using the registration defined by `system/daemon-connection`. Availability describes the connection to the daemon independently of agent readiness.

#### Scenario: Installation in progress

- **WHEN** a new host has exchanged its setup token but has never registered
- **THEN** the record remains pending

#### Scenario: First registration without agents

- **WHEN** the service registers successfully on a host with no configured agents or workspaces
- **THEN** the operator sees the daemon online

#### Scenario: Previously connected host goes away

- **WHEN** the gateway loses the registered connection or restarts without a current connection
- **THEN** it shows the previously registered daemon offline until it registers again

### Requirement: Restore access to an existing daemon

The gateway SHALL let an operator obtain a fresh setup command for an existing record while retaining its ID, name and any bot bindings.

#### Scenario: Replace a lost setup command

- **WHEN** an operator requests a replacement command for a pending daemon
- **THEN** the new command targets the same record and supersedes the earlier unredeemed command

#### Scenario: Reconnect an installed host

- **WHEN** an operator requests a replacement command for an enrolled daemon
- **THEN** the existing installation can continue operating until the replacement token is exchanged
- **AND** after the replacement registers, the same record and bindings refer to the new connection

#### Scenario: Withdraw access

- **WHEN** the operator revokes the daemon's credentials
- **THEN** the host loses access and the record remains available for a future replacement command
