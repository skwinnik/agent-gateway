# Spec Delta

## MODIFIED Requirements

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
