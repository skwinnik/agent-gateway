# system/worktree-development Specification

## Purpose

Let developers run a gateway and local daemons in each worktree independently, including simultaneous sessions under one OS account.

## Requirements

### Requirement: Start each application from the checkout

After dependency installation, `pnpm dev:gateway` and `pnpm dev:daemon` SHALL run the current worktree's sources from the repository root without a prior build. The gateway MUST start the dashboard with live updates and the management API together, leave the daemon stopped and print the actual dashboard URL, WSS endpoint and command to start the local daemon when ready. `pnpm dev` SHALL remain an alias for `pnpm dev:gateway`.

#### Scenario: Start a fresh worktree

- **WHEN** a developer runs `pnpm dev:gateway` after a frozen install with no build outputs
- **THEN** the printed dashboard URL serves the dashboard, API and interactive reference and the terminal suggests `pnpm dev:daemon` in the same worktree
- **AND** no daemon record or enrollment token is created by gateway startup

#### Scenario: Run the dashboard separately

- **WHEN** a developer starts `pnpm dev:ui` while two worktree gateways are running
- **THEN** the dashboard uses its own worktree's management address by default and respects an explicit `GATEWAY_MANAGEMENT_URL`
- **AND** without a local gateway or explicit target it reports how to select a gateway instead of sending requests to an unrelated listener

### Requirement: Run concurrent worktrees on loopback

Each worktree gateway SHALL bind separate loopback management and WSS listeners without requiring port configuration. It SHALL prefer its previous ports when available and choose free ports on conflicts. Each worktree MUST allow only one running gateway. Stopping a process or failing to start MUST release only the resources acquired by that process.

#### Scenario: Launch two pairs concurrently

- **WHEN** two worktrees start gateways and daemons under the same OS account with the preferred ports already occupied
- **THEN** both gateways start on available ports and each dashboard lists only its own registered daemon
- **AND** stopping one pair leaves the other dashboard, live updates and daemon connection usable

#### Scenario: Attempt a duplicate gateway launch

- **WHEN** another gateway starts in an already running worktree
- **THEN** it exits unsuccessfully with a worktree-specific diagnostic and leaves the existing gateway and daemon connected

### Requirement: Keep development state private to its worktree

Each worktree MUST keep its gateway database, secrets, daemon credentials, runtime data, locks, sockets and TLS trust independent of all other worktrees and the installed applications. Persistent application state SHALL live under the worktree's private, Git-ignored `.dev/` directory and survive restarts. Development servers MUST prevent browser access to those files. The launchers MUST preserve the user's real home for external programs.

#### Scenario: Develop alongside an installation

- **WHEN** a developer starts a fresh worktree while a regular gateway and service are running under the same account
- **THEN** the worktree starts empty, leaves both installed state directories and services untouched and can still discover the account's ACP tools
- **AND** the applications remain usable from a worktree whose absolute path exceeds the platform's local socket length limit

#### Scenario: Reset one environment

- **WHEN** the developer stops all processes in one worktree, removes its `.dev/` and starts the pair again
- **THEN** the new environment has a fresh database and identity and every other worktree retains its own data and connections

#### Scenario: Request a private file through the dashboard

- **WHEN** a client requests a development key, configuration or database using a project URL or a filesystem URL on either dashboard server
- **THEN** the response discloses none of the file contents

### Requirement: Enroll the default daemon on first use

With no arguments, `pnpm dev:daemon` SHALL start a foreground daemon for the current worktree. On first use it MUST provision one distinct local record and enroll through the normal single-use exchange in `system/daemon-connection` without operator input. Subsequent launches MUST reuse its ID and key. Automatic startup MUST keep tokens and keys out of command lines, logs and dashboard responses.

#### Scenario: First and subsequent launches

- **WHEN** a developer starts the default daemon, stops it and runs the same command again
- **THEN** the dashboard shows one automatic daemon and its original ID returns online after acknowledged registration without key rotation
- **AND** a manually created record with the same display name remains independent

#### Scenario: Start before the gateway

- **WHEN** the first daemon launch cannot find a running gateway in this worktree
- **THEN** it exits unsuccessfully with a hint to run `pnpm dev:gateway` and leaves other gateways and saved bindings untouched

#### Scenario: Recover from interrupted enrollment or rejected credentials

- **WHEN** an earlier enrollment has an uncertain outcome or the gateway rejects saved credentials
- **THEN** the developer receives actionable recovery guidance and a normal retry cannot create a duplicate record, replay the previous token or silently replace a revoked key

### Requirement: Reconnect to the issuing worktree

On each connection attempt a development daemon SHALL resolve its own gateway's current endpoint and verify its current TLS certificate and hostname before sending credentials. A change of port or certificate alone MUST NOT require enrollment. Missing or invalid local connection information MUST prevent credential transmission to any fallback endpoint.

#### Scenario: Another worktree takes the old port

- **WHEN** a gateway restarts with a fresh certificate and a new WSS port while another worktree holds the old port
- **THEN** the original running daemon reconnects to its own gateway with its saved ID and key and sends no credentials to the other gateway
- **AND** a subsequent daemon restart also uses the new endpoint

#### Scenario: A different listener answers

- **WHEN** the selected listener presents a certificate that does not match the current worktree's trusted certificate
- **THEN** the connection fails before enrollment or authentication and the saved binding remains intact
