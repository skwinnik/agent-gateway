# Spec Delta

## ADDED Requirements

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
