# Spec Delta

## Purpose

Define how an operator installs and manages one persistent daemon per OS account on a macOS or Linux host.

## ADDED Requirements

### Requirement: Install from one command

The host CLI SHALL support `setup --url <wss-url> --token <setup-token>` with zero or more `--header "Name: value"` options. One invocation SHALL enroll, install and start the service without a separate login, manual configuration or work directory selection.

#### Scenario: Fresh host over SSH

- **WHEN** a user runs the gateway's setup command on a supported host and grants the required OS permissions
- **THEN** setup reports success and the daemon ID only after the installed service receives registration confirmation from the gateway
- **AND** no interactive setup choices are required

#### Scenario: Registration times out

- **WHEN** the service starts but registration does not complete within the setup deadline
- **THEN** setup exits with a nonzero status, distinguishes installed from online and points to local diagnostics
- **AND** the service can still recover from a temporary outage as specified in `system/daemon-connection`

### Requirement: Check the host before enrollment

Setup MUST validate its inputs, account, persistent storage, system service support and access to required privileges before redeeming a token. A failed check MUST leave the current installation and the token unchanged.

#### Scenario: Cannot install a system service

- **WHEN** the host lacks a supported service manager, the invoking account is root or elevation is denied
- **THEN** the CLI identifies the failed prerequisite and exits unsuccessfully before enrollment

#### Scenario: Existing installation targets a different gateway

- **WHEN** the supplied endpoint differs from the one configured for this user
- **THEN** setup refuses to overwrite the binding or send saved headers to that endpoint

### Requirement: Run independently of login sessions

The daemon SHALL run under the installing user's non-root account as a macOS system LaunchDaemon or a Linux systemd system service with `User=`. Elevated privileges MUST be limited to system service administration.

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

The CLI and service SHALL allow at most one running daemon for each OS user on a host, including foreground runs. Different users SHALL have independent service identities and local state.

#### Scenario: Concurrent starts

- **WHEN** the same user attempts a foreground `run` while the service is running
- **THEN** the CLI reports the conflict without starting a second connection or disrupting the live process

#### Scenario: Two users share a machine

- **WHEN** a second user installs a daemon for a different record
- **THEN** each service can start and stop independently and each reads only its own configuration

### Requirement: Persist credentials and resume interrupted setup

Setup SHALL save the gateway endpoint, daemon ID, permanent key and optional headers in owner-only storage after successful enrollment. It MUST NOT persist the setup token. A user with saved credentials SHALL be able to resume installation with `setup` alone.

#### Scenario: Service installation fails after credentials are saved

- **WHEN** the user retries `setup` after correcting the local problem
- **THEN** the CLI reuses the saved credentials and finishes installation without a second token exchange or a duplicate service

#### Scenario: Enrollment is rejected

- **WHEN** the gateway rejects an attempted replacement
- **THEN** the CLI reports the failure and preserves the previous configuration and service

#### Scenario: No usable credentials after an uncertain exchange

- **WHEN** setup cannot confirm the outcome of an exchange or cannot save the returned key
- **THEN** it reports that a fresh command for the same record is needed and does not automatically replay the token

### Requirement: Operate the local daemon

The CLI SHALL expose `status`, `logs`, `start`, `stop`, `restart`, `run` and `uninstall` for the invoking account. Local controls SHALL work when the gateway is unreachable.

#### Scenario: Diagnose an outage

- **WHEN** the process is alive but disconnected
- **THEN** `status` distinguishes the service state from gateway connectivity and `logs` provides local diagnostics

#### Scenario: Control the installed service

- **WHEN** the user stops the service, runs it in the foreground and exits the foreground process
- **THEN** the service manager honors the explicit stop and `run` stays attached until exit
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
