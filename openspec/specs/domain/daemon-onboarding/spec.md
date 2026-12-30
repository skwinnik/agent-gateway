# domain/daemon-onboarding Specification

## Purpose

Let an operator connect a host to a named daemon, see whether it is reachable and restore access without losing its identity.

## Requirements

### Requirement: Provision a named daemon

The gateway SHALL let an authorized operator create a persistent daemon record before the host connects and choose a copyable command for foreground execution (`run`) or service installation (`setup`) as defined in `system/daemon-service`.

#### Scenario: Operator prepares a new host

- **WHEN** an operator creates a daemon named "Build Mac" and selects a launch mode
- **THEN** the gateway assigns a stable ID and shows the name and a pending state
- **AND** the command uses the selected mode, the public WSS URL and a setup token for this record
- **AND** the command contains neither a permanent key nor proxy headers

#### Scenario: Operator returns to the record

- **WHEN** the operator reads the record after the gateway restarts
- **THEN** the same ID and name are available
- **AND** the gateway does not reveal the previously issued token or a daemon key

### Requirement: Show availability of the registered daemon

The gateway SHALL distinguish pending, online and offline daemons using the registration defined by `system/daemon-connection`. Availability describes the connection to the daemon independently of agent readiness.

#### Scenario: Enrollment before registration

- **WHEN** a new host has exchanged its setup token but has never registered
- **THEN** the record remains pending

#### Scenario: First registration without agents

- **WHEN** the daemon registers in either mode on a host with no configured agents or workspaces
- **THEN** the operator sees the daemon online

#### Scenario: Move a foreground daemon to a service

- **WHEN** the operator stops a registered foreground daemon and later starts it as a service
- **THEN** the same record goes offline on disconnect and returns online when the service registers
- **AND** the operator keeps the same ID and any bot bindings without requesting another command from the gateway

#### Scenario: Previously connected host goes away

- **WHEN** the gateway loses the registered connection or restarts without a current connection
- **THEN** it shows the previously registered daemon offline until it registers again

### Requirement: Restore access to an existing daemon

The gateway SHALL let an operator obtain a fresh `run` or `setup` command for an existing record while retaining its ID, name and any bot bindings.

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

### Requirement: Pin the daemon version in onboarding commands

For both `create` and `reconnect`, the gateway SHALL return a copyable `npx -y @skwinnik/agent-gateway-daemon@<version>` command for the requested `run` or `setup` mode. The exact version MUST be the running gateway server's product version from `system/release-distribution`, including any canary suffix. Issuing the command MUST NOT update an installed daemon or require equal versions for existing connections.

#### Scenario: Provision against an older stable gateway

- **WHEN** an operator uses a newer admin CLI to request `create` in `run` mode from a gateway serving version `0.2.3`
- **THEN** the command starts with `npx -y @skwinnik/agent-gateway-daemon@0.2.3 run` even if `latest` points elsewhere
- **AND** it preserves shell quoting for the public WSS URL and the single-use token

#### Scenario: Replace credentials on a canary installation

- **WHEN** a gateway serving `0.2.4-canary.42` issues a `reconnect` command for `setup` and the canary channel later advances
- **THEN** the copied command still selects `@skwinnik/agent-gateway-daemon@0.2.4-canary.42` for the same daemon record
- **AND** it contains neither a permanent key nor host-supplied headers
