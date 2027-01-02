# system/daemon-service Specification

## Purpose

Define how an operator runs a daemon in the foreground or as a background service with one shared configuration per OS account on macOS and Linux.

## Requirements

### Requirement: Choose how to start the daemon

The host CLI SHALL accept `--url <wss-url> --token <setup-token>` and repeatable `--header "Name: value"` options with either `run` or `setup`. When the launch prerequisites are met, either command SHALL enroll and start the daemon in one invocation without a separate gateway login, manual configuration or work directory selection.

#### Scenario: First launch without service installation

- **WHEN** a user runs `run --url <wss-url> --token <setup-token>` on a fresh host without service administration privileges
- **THEN** the CLI enrolls the host, saves its configuration and runs the daemon in the foreground
- **AND** it reports the daemon ID and online state after registration without requesting elevation or requiring a service manager

#### Scenario: First service installation over SSH

- **WHEN** a user runs the gateway's setup command on a supported host and grants the required OS permissions
- **THEN** setup reports success and the daemon ID only after the installed service receives registration confirmation from the gateway
- **AND** no interactive setup choices are required

#### Scenario: Missing configuration

- **WHEN** no credentials are saved and the user invokes either command without providing both the URL and the token
- **THEN** it exits unsuccessfully with instructions to provide the gateway URL and token before any service changes

### Requirement: Run in the foreground with or without a TTY

`run` SHALL operate in the foreground without requiring a TTY, reading stdin or prompting for input. Closed stdin or end-of-file MUST NOT stop the daemon. The command MUST NOT install, enable, start, stop or modify an OS service.

#### Scenario: Start a container without a terminal

- **WHEN** a container starts `run` with valid enrollment arguments, no TTY, closed stdin and redirected output
- **THEN** the daemon saves its configuration, registers and continues running in the foreground
- **AND** it can reconnect after a temporary gateway outage without input

#### Scenario: Missing credentials in an unattended launch

- **WHEN** `run` starts without a TTY, saved credentials or enrollment arguments
- **THEN** it writes an actionable error to stderr and exits with a nonzero status without waiting for input

### Requirement: Report foreground activity on standard streams

`run` SHALL write operational logs to stdout and errors to stderr, including when both streams are redirected. The same secret protection rules SHALL apply to both streams.

#### Scenario: Collect container logs

- **WHEN** a supervisor captures output from `run` through pipes during registration and a subsequent connection failure
- **THEN** stdout reports registration and stderr reports the failure without revealing the token, key or header values

### Requirement: Stop foreground execution on signals

On `SIGINT` or `SIGTERM`, `run` SHALL cancel pending reconnect attempts, close any active connection, release its instance lock and exit without restarting itself. It MUST preserve the saved configuration.

#### Scenario: Stop and run again

- **WHEN** the user presses Ctrl+C after registration
- **THEN** the foreground process closes its connection and exits without automatic restart
- **AND** a later `run` with no arguments starts from the saved configuration

#### Scenario: Stop and replace a container

- **WHEN** the foreground daemon receives `SIGTERM` while connected or waiting to reconnect
- **THEN** it exits without further connection attempts
- **AND** a replacement container running `run` with the same configuration volume registers under the same ID without a new token

### Requirement: Wait for service registration

`setup` SHALL install and start the platform's service and wait for confirmation of its live registration within a bounded deadline.

#### Scenario: Registration times out

- **WHEN** the service starts but registration does not complete within the setup deadline
- **THEN** setup exits with a nonzero status, distinguishes installed from online and points to local diagnostics
- **AND** the service can still recover from a temporary outage as specified in `system/daemon-connection`

### Requirement: Check prerequisites for the selected mode

Both commands MUST validate inputs, account, persistent storage and the existing binding before redeeming a token. Of the two launch modes, only `setup` SHALL check service support. It MUST check the user's graphical session on macOS and service administration privileges on Linux. A failed check MUST leave the current configuration, any running daemon and the token unchanged.

#### Scenario: Cannot install a service

- **WHEN** a user invokes `setup` on a host without a supported service manager, as root or on Linux without permission to elevate
- **THEN** the CLI identifies the failed prerequisite and exits unsuccessfully before enrollment

#### Scenario: SSH without a macOS desktop session

- **WHEN** the invoking macOS account has no graphical session and runs `setup`
- **THEN** the CLI explains how to sign in to the desktop or use `run` and exits before enrollment without requesting elevation
- **AND** foreground execution remains available without a graphical session

#### Scenario: Saved configuration targets a different gateway

- **WHEN** the supplied endpoint differs from the one configured for this user
- **THEN** either command refuses to overwrite the binding or send saved headers to that endpoint

### Requirement: Run a user LaunchAgent on macOS

On macOS, `setup` SHALL install a LaunchAgent for the invoking non-root user. Installation, service controls and removal MUST work without sudo or administrator access. The agent SHALL run in that user's graphical session and start at graphical login using the staged runtime and saved configuration. Startup before login is unnecessary.

#### Scenario: Install over SSH while signed in to macOS

- **WHEN** a user with an active graphical session invokes `setup` over SSH and disconnects after registration
- **THEN** the LaunchAgent remains online under that account while the graphical session stays active
- **AND** no system service or privileged helper is installed

#### Scenario: The macOS user signs out and signs back in

- **WHEN** the user signs out of the desktop
- **THEN** the LaunchAgent stops with the graphical session
- **AND** at the next graphical login it starts and reconnects without another token, shell initialization, npm download or the original npx cache

#### Scenario: The macOS agent crashes

- **WHEN** an enabled LaunchAgent crashes during the user's graphical session
- **THEN** launchd attempts to restart it under the same account

### Requirement: Run the Linux system service independently of login sessions

On Linux, the installed service SHALL run under the installing user's non-root account as a systemd system service with `User=`. Elevated privileges MUST be limited to system service administration.

#### Scenario: Last session closes

- **WHEN** the last SSH or desktop session for the installing account ends
- **THEN** the service remains running with that account's permissions

#### Scenario: Host boots without a login

- **WHEN** the host reaches system service startup with the account's files available
- **THEN** the service starts without an interactive login, shell initialization, an npm download or the original npx cache
- **AND** it connects using its saved configuration

#### Scenario: The runtime crashes

- **WHEN** an enabled daemon process crashes
- **THEN** the OS service manager attempts to restart it under the same account

### Requirement: Enforce one instance per account and host

The regular CLI and service SHALL allow at most one running daemon for each OS user on a host, including foreground runs. Different users SHALL have independent service identities and local state. Foreground processes launched via `system/worktree-development` SHALL enforce one instance per worktree and daemon identity independently of that limit. Development commands MUST leave OS services untouched.

#### Scenario: Concurrent starts

- **WHEN** the same user attempts `run` while the service is running or `setup` while a foreground daemon is running
- **THEN** the CLI reports the conflict before consuming a token or changing the configuration or service
- **AND** the existing process remains connected

#### Scenario: Two users share a machine

- **WHEN** a second user installs a daemon for a different record
- **THEN** each service can start and stop independently and each reads only its own configuration

#### Scenario: Race two first launches

- **WHEN** two terminals in the same fresh worktree run `pnpm dev:daemon` concurrently
- **THEN** only one process can request automatic provisioning and register and the other reports a conflict without consuming a token or changing saved state
- **AND** after the running process exits a new launch can reuse the same identity

#### Scenario: Run multiple development identities under one account

- **WHEN** an installed service, a default daemon in each of two worktrees and a manual daemon in one worktree run under the same account
- **THEN** each uses independent state and local controls and stopping a development process leaves all other instances running

### Requirement: Share saved credentials across launches

After successful enrollment, both commands SHALL save the gateway endpoint, daemon ID, permanent key and optional headers in the same owner-only configuration before starting the daemon. Both MUST discard the single-use token and support argument-free launches with saved credentials.

#### Scenario: Install after a foreground trial

- **WHEN** the user stops the first foreground run and invokes `setup` without arguments
- **THEN** the CLI installs and starts the service from the saved configuration using the connection contract in `system/daemon-connection`

#### Scenario: Service installation fails after credentials are saved

- **WHEN** the user retries `setup` after correcting the local problem
- **THEN** the CLI reuses the saved credentials and finishes installation without a second token exchange or a duplicate service

#### Scenario: Enrollment is rejected

- **WHEN** the gateway rejects an attempted replacement
- **THEN** the CLI reports the failure and preserves the previous configuration and any installed service

#### Scenario: No usable credentials after an uncertain exchange

- **WHEN** either command cannot confirm the outcome of an exchange or cannot save the returned key
- **THEN** it reports that a fresh command for the same record is needed and does not automatically replay the token

### Requirement: Operate the local daemon

The CLI SHALL expose `status`, `logs`, `start`, `stop`, `restart`, `run` and `uninstall` for the invoking account. Local controls SHALL work when the gateway is unreachable.

#### Scenario: Diagnose an outage

- **WHEN** the process is alive but disconnected
- **THEN** `status` distinguishes the service state from gateway connectivity and `logs` provides local diagnostics

#### Scenario: Control the installed service

- **WHEN** the user stops the service, invokes `run` without arguments and exits the foreground process
- **THEN** `run` uses the saved configuration and leaves the service stopped
- **AND** `start` starts the installed service and `restart` replaces its process using the saved configuration

#### Scenario: Remove the service

- **WHEN** the user runs `uninstall`
- **THEN** the CLI stops the service, removes its automatic startup and reports which local files remain
- **AND** the gateway record and other users' services are unaffected

### Requirement: Protect local secrets

The system MUST exclude setup tokens, daemon keys and header values from diagnostics, logs, service definitions and service process arguments. It MUST restrict access to saved secrets to the owning account and system administrators.

#### Scenario: Inspect the installation after a connection error

- **WHEN** an operator inspects CLI errors, status, logs, service arguments and service definitions
- **THEN** none contains credential or header values, even if a remote error echoes the request

### Requirement: Inspect daemon commands without running them

The daemon CLI SHALL print help and version information to stdout and exit successfully without requiring a valid daemon account, reading saved credentials, contacting the gateway or invoking the service manager. Each public operation SHALL support `<command> --help`.

#### Scenario: Discover available commands

- **WHEN** an operator invokes the daemon CLI with no arguments or with `--help`
- **THEN** the help lists and describes `run`, `setup`, `status`, `logs`, `start`, `stop`, `restart` and `uninstall`
- **AND** the internal `service` entry point is absent from the command list

#### Scenario: Check launch options before enrollment

- **WHEN** an operator runs `run --help` or `setup --help` on an unconfigured host
- **THEN** the help describes the selected launch mode, `--url`, `--token` and the repeatable `--header` option
- **AND** the CLI leaves the host unconfigured

#### Scenario: Check a local operation before using it

- **WHEN** an operator requests `--help` for `status`, `logs`, `start`, `stop`, `restart` or `uninstall`
- **THEN** the CLI shows usage for that command without executing it or changing local state

#### Scenario: Identify the installed daemon

- **WHEN** an operator invokes the daemon CLI with `--version`
- **THEN** stdout contains only the daemon package version followed by a newline

### Requirement: Reject invalid daemon command syntax safely

The CLI MUST reject malformed invocations with a nonzero exit status and a diagnostic on stderr before running the requested operation. The diagnostic MUST NOT echo supplied argument values. For both `run` and `setup`, the CLI SHALL accept at most one `--url` and one `--token` per invocation.

#### Scenario: Supply an unknown command or malformed arguments

- **WHEN** an invocation contains an unknown command, an unknown option, an option missing its required value or an unexpected positional argument
- **THEN** the CLI reports the argument error without printing sensitive input to either output stream
- **AND** it leaves the saved configuration, running daemon and installed service unchanged

#### Scenario: Repeat an enrollment option

- **WHEN** an operator repeats `--url` or `--token` in a `run` or `setup` invocation, including with the `--option=value` form
- **THEN** the CLI identifies the repeated option by name and exits before contacting the gateway or consuming a token

#### Scenario: Supply multiple proxy headers

- **WHEN** an operator supplies multiple valid `--header` options with distinct names to either launch command
- **THEN** the CLI retains every field in the supplied order for validation and use under `system/daemon-connection`

### Requirement: Preserve the service manager entry point

The installed daemon SHALL accept `service <installation>` with exactly one UUIDv4 installation ID. It MUST use the saved configuration and MUST reject enrollment options in this mode.

#### Scenario: Start an installed daemon

- **WHEN** launchd or systemd invokes the staged daemon with a valid installation ID and usable saved credentials
- **THEN** the daemon starts in service mode using its saved identity without exchanging a setup token
- **AND** local status reports the supplied installation ID so setup can identify this process

#### Scenario: Reject an invalid service invocation

- **WHEN** the installation ID is missing or invalid, or the invocation includes an extra argument or a launch option
- **THEN** the CLI exits unsuccessfully before starting the daemon or attempting enrollment

### Requirement: Install the bundled runtime with the service

On supported macOS and Linux hosts `setup` SHALL install a complete matching daemon and Pi distribution that remains usable independently of the original package, working directory and npx cache. It MUST verify the installed distribution before treating a running service as up to date. Service definitions and startup MUST contain no model credentials.

#### Scenario: Remove temporary installation files

- **WHEN** the installed service restarts after the operator removes the original package and npx cache
- **THEN** Pi checks and sessions run without fetching software, login prompts or a global Pi installation
- **AND** service registration remains independent of provider configuration

#### Scenario: Upgrade an online installation

- **WHEN** an operator runs setup for a newer distribution against a running older service with unchanged enrollment
- **THEN** the service uses the matching new daemon and Pi with the existing identity and persisted session data
- **AND** rerunning the same setup for a complete healthy installation does not restart the service

#### Scenario: Stage an incomplete distribution

- **WHEN** installation cannot prepare every required runtime file
- **THEN** setup reports a failure without activating a partial release or destroying the last complete installation
