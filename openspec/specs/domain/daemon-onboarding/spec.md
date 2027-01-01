# domain/daemon-onboarding Specification

## Purpose

Let an operator connect a host to a named daemon, see whether it is reachable and restore access without losing its identity.

## Requirements

### Requirement: Provision a named daemon

The gateway SHALL let an operator create a persistent daemon record before the host connects and choose a copyable command for foreground execution (`run`) or service installation (`setup`) as defined in `system/daemon-service`. The worktree gateway in `system/worktree-development` SHALL offer only foreground execution. The operator MUST be able to do this through the local CLI, the dashboard or an external client using `system/gateway-management-api`.

#### Scenario: Operator prepares a new host

- **WHEN** an operator creates a daemon named "Build Mac" and selects a launch mode
- **THEN** the gateway assigns a stable ID and shows the name and a pending state
- **AND** the command uses the selected mode, the public WSS URL and a setup token for this record
- **AND** the command contains neither a permanent key nor proxy headers

#### Scenario: Operator returns to the record

- **WHEN** the operator reads the record after the gateway restarts
- **THEN** the same ID and name are available
- **AND** the gateway does not reveal the previously issued token or a daemon key

#### Scenario: Exercise onboarding in a worktree

- **WHEN** a developer creates a named daemon on the worktree gateway before or after automatic enrollment
- **THEN** the gateway assigns a separate pending ID and issues a manual foreground command
- **AND** automatic startup never claims that pending ID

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

The gateway SHALL let an operator obtain a fresh `run` or `setup` command (only `run` on the worktree gateway) for an existing record while retaining its ID, name and any gateway agent bindings. A binding identifies the daemon and its local runtime for a logical assistant (Agent).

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

#### Scenario: Replace an expired manual development command

- **WHEN** the developer follows the worktree dashboard's replacement instructions for a pending ID
- **THEN** the command targets that worktree and ID with a fresh token and leaves the automatic daemon's credentials untouched

### Requirement: Pin the daemon version in onboarding commands

For `create` and `reconnect`, the gateway SHALL default to `npx` with `@skwinnik/agent-gateway-daemon` pinned to the running server's exact version from `system/release-distribution`, including any canary suffix. With `gateway serve --dev`, both launch modes MUST use the same checkout's daemon build. The worktree gateway MUST target its own sources with `pnpm dev:daemon`. Issuing a command MUST NOT update installed daemons or require matching versions for existing connections.

#### Scenario: Provision against an older stable gateway

- **WHEN** an operator uses a newer admin CLI to request `create` in `run` mode from a gateway serving version `0.2.3`
- **THEN** the command starts with `npx -y @skwinnik/agent-gateway-daemon@0.2.3 run` even if `latest` points elsewhere
- **AND** it preserves shell quoting for the public WSS URL and the single-use token

#### Scenario: Replace credentials on a canary installation

- **WHEN** a gateway serving `0.2.4-canary.42` issues a `reconnect` command for `setup` and the canary channel later advances
- **THEN** the copied command still selects `@skwinnik/agent-gateway-daemon@0.2.4-canary.42` for the same daemon record
- **AND** it contains neither a permanent key nor host-supplied headers

#### Scenario: Test the daemon on the development machine

- **WHEN** the gateway starts with `--dev` and issues a command through the dashboard, API or CLI
- **THEN** the command runs Node.js with the shell-quoted absolute path to the checkout's daemon build, the selected mode, the configured WSS URL and the single-use token
- **AND** the command works from any directory on that machine without contacting npm

#### Scenario: The local daemon has not been built

- **WHEN** the gateway starts with `--dev` and the checkout lacks the daemon build
- **THEN** startup fails with instructions to build the project

#### Scenario: Copy a command across terminals

- **WHEN** a worktree gateway issues a manual command and the developer runs it from a terminal in another directory
- **THEN** the command selects the issuing checkout even if the path contains spaces or apostrophes
- **AND** it supplies the actual WSS URL and the single-use token to that checkout's foreground launcher without requiring build output or a published daemon

### Requirement: Copy the connection command from the dashboard

The dashboard SHALL let the operator enter a daemon name, see the available launch modes before submitting, and copy the complete issued command in one action. It SHALL distinguish foreground and service modes on regular gateways and show only foreground on a worktree gateway. It MUST show when the token expires and track the new daemon while the operator runs the command on the host. Dismissing or refreshing the view MUST discard the displayed command.

#### Scenario: Connect in the foreground

- **WHEN** an operator selects `run`, creates a daemon and chooses Copy
- **THEN** the clipboard receives the exact foreground command and the dashboard shows that it is waiting for the host
- **AND** the dashboard reports success and removes the command when the same daemon registers

#### Scenario: Install a service

- **WHEN** the operator selects `setup` and creates a daemon
- **THEN** the dashboard provides the service installation command for the new record
- **AND** if the browser blocks clipboard access the operator can select the complete command manually without issuing a new token

#### Scenario: The operator misses the enrollment window

- **WHEN** the displayed command expires before use and the record still exists
- **THEN** the dashboard stops offering it for copying and explains how to obtain a replacement for the same ID with the gateway CLI
- **AND** the pending record remains visible without creating a duplicate

#### Scenario: Another client deletes the pending daemon

- **WHEN** the dashboard learns that another client deleted the daemon whose connection command is open
- **THEN** it discards the command and tells the operator that the record was deleted
- **AND** it no longer offers to copy the command or suggests a replacement for that ID

#### Scenario: Test a manual connection alongside the automatic daemon

- **WHEN** a developer chooses **Add daemon** on a worktree dashboard and runs the copied command with the default daemon already online
- **THEN** the dashboard reports success only for the newly issued ID and both daemons remain online with independent saved state
- **AND** stopping the manual daemon leaves the default daemon and its next argument-free launch unchanged

#### Scenario: Reject invalid manual enrollment

- **WHEN** the developer supplies an incomplete manual command, a different gateway URL or an expired or consumed token
- **THEN** the command fails without exposing credentials, falling back to automatic enrollment or changing the saved identity of either daemon

### Requirement: Monitor all daemon connections in the dashboard

The dashboard SHALL list each known daemon's name and availability, plus the OS and software version of a live registration when available. It MUST support search by stable ID without displaying the ID in the table or selection lists. It MUST reflect changes without a manual refresh and distinguish loss of dashboard updates from loss of a daemon connection. Selecting the name or any passive part of a row MUST open the daemon detail page for that ID.

#### Scenario: Start with no records

- **WHEN** the dashboard loads an empty list
- **THEN** the operator sees an invitation to add the first daemon

#### Scenario: Follow multiple hosts

- **WHEN** a CLI-created daemon and a dashboard-created daemon have the same name and only one registers
- **THEN** searching by either ID finds the corresponding row and only the registered daemon appears online
- **AND** when that host disconnects and reconnects, its row follows the new state and registration details while the other stays pending

#### Scenario: Live updates stop

- **WHEN** the browser loses the update stream
- **THEN** the dashboard indicates that its data may be stale without declaring the daemons offline
- **AND** after reconnecting it replaces stale data with the current records and clears the warning

#### Scenario: Open a specific daemon from the list

- **WHEN** an operator views two hosts with the same name on desktop or mobile
- **THEN** each row shows the name without a computer icon or a separate **Runtimes** action
- **AND** clicking a passive cell or activating the name by keyboard opens that daemon's details with its name, availability and the runtime area defined in `domain/runtime-onboarding`
- **AND** the Daemons breadcrumb returns to the list

#### Scenario: Inspect a host while updates are interrupted

- **WHEN** the operator opens a row from the last known snapshot while the gateway reconnects
- **THEN** the selected host stays identifiable and remote runtime actions are unavailable until a live, capable host is available
- **AND** reconnecting never runs a check or change on the operator's behalf

#### Scenario: Delete from a navigable row

- **WHEN** the operator chooses the delete icon and cancels the confirmation
- **THEN** the dialog targets that daemon alone and the list stays open throughout without opening daemon details

### Requirement: Delete a daemon from the gateway

The gateway SHALL let an operator permanently delete a pending, online or offline daemon by ID through the dashboard or an external client using `system/gateway-management-api`. The dashboard MUST ask for confirmation, show the selected name and full ID, and explain that deletion ends access, cannot be undone and leaves the host's service and local configuration in place.

#### Scenario: Cancel deletion

- **WHEN** the operator selects **Delete daemon** and dismisses the confirmation
- **THEN** the dashboard sends no deletion request and the daemon keeps its record and access

#### Scenario: Delete one of two daemons with the same name

- **WHEN** the operator confirms deletion of one of two daemons named "Build Mac"
- **THEN** only the selected ID disappears from every connected dashboard without a manual refresh
- **AND** the other daemon keeps its ID, credentials and connection

#### Scenario: Retire a connected host

- **WHEN** the operator deletes an online daemon
- **THEN** the host loses access while its local service installation and saved configuration remain intact
- **AND** the previous ID stays absent after a gateway restart and cannot receive a replacement command through `gateway reconnect`
- **AND** creating another daemon with the same name assigns a new ID

#### Scenario: The gateway cannot save the deletion

- **WHEN** a storage failure prevents the gateway from deleting the record
- **THEN** the dashboard reports the failure and keeps the record visible
